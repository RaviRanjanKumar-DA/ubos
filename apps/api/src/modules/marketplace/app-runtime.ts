import { BadRequestException, HttpException } from '../../http/exceptions';
import { createHmac } from 'crypto';
import { z } from 'zod';
import { API_SCOPES, APP_CATEGORIES, APP_KEY, SETTING_KEY, WEBHOOK_EVENTS, manifestProblems, manifestUrls, type ApiScope, type AppCategory, type AppManifest, type WebhookEvent } from '@ubos/shared';
import { decrypt } from '../../auth/crypto';
import { isDevMode } from '../../common/env';
import { assertPublicUrl, publicFetch } from '../../common/ssrf';
import { ownOrigins } from '../../common/addresses';

/** Slice 7.4: app manifest validation, signing, and calls from UBOS to an app. */

const Url = z.string().trim().url().max(500);
const Label = z.string().trim().min(1).max(60);
export const ManifestSchema = z.object({
  scopes: z.array(z.enum(Object.keys(API_SCOPES) as [ApiScope, ...ApiScope[]])).max(10).default([]),
  events: z.array(z.enum(Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]])).max(20).default([]),
  webhookUrl: Url.nullable().optional(),
  installUrl: Url.nullable().optional(),
  uninstallUrl: Url.nullable().optional(),
  settings: z.array(z.object({
    key: z.string().regex(SETTING_KEY), label: Label, type: z.enum(['text', 'secret', 'select', 'checkbox']),
    options: z.array(z.string().trim().min(1).max(60)).max(30).optional(), required: z.boolean().optional(), help: z.string().trim().max(200).optional(),
  }).strict()).max(10).default([]),
  leadTab: z.object({ label: Label, url: Url }).strict().nullable().optional(),
  leadActions: z.array(z.object({ key: z.string().regex(SETTING_KEY), label: Label, url: Url }).strict()).max(5).default([]),
}).strict();

export const AppMeta = z.object({
  name: z.string().trim().min(2).max(60),
  tagline: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(4000),
  publisher: z.string().trim().min(2).max(80),
  website: Url.refine((u) => /^https?:\/\//i.test(u)).nullable().optional(),
  category: z.enum(Object.keys(APP_CATEGORIES) as [AppCategory, ...AppCategory[]]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#5b3fd6'),
}).strict();
export const AppBody = AppMeta.extend({
  key: z.string().regex(APP_KEY, 'Use 3-40 lowercase letters, digits and -'),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'Use a version like 1.0.0').default('1.0.0'),
  manifest: ManifestSchema,
}).strict();

/** Checks a manifest's rules and that every address is reachable from the internet (not this server's network). */
export async function checkManifest(m: AppManifest) {
  const problems = manifestProblems(m, isDevMode());
  if (problems.length) throw new BadRequestException({ code: 'INVALID_MANIFEST', message: problems[0], details: { problems } });
  // An app page on UBOS's own address would run with UBOS's rights inside the lead-page frame: never allowed.
  const own = new Set([...ownOrigins(), process.env.API_PUBLIC_URL ?? 'http://localhost:4000'].flatMap((x) => x.split(',')).map((x) => { try { return new URL(x.trim()).origin; } catch { return ''; } }));
  for (const u of manifestUrls(m)) {
    if (own.has(new URL(u).origin)) throw new BadRequestException({ code: 'INVALID_MANIFEST', message: `${u} is a UBOS address; apps must use their own site`, details: { problems: ['App addresses must not be on UBOS'] } });
    await assertPublicUrl(u);
  }
}

export const asManifest = (v: unknown): AppManifest => ManifestSchema.parse(v ?? {}) as AppManifest;

/** Same signature format as UBOS webhooks: `t=<unix>,v1=<hex HMAC-SHA256 of "t.body">`. */
export function signature(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** A short-lived signed context for a lead tab: `<base64url JSON>.<hex HMAC>`; carries ids only, no personal data. */
export function contextToken(secret: string, payload: Record<string, unknown>, ttlSec = 600) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** POSTs a signed JSON body to an app (8 s limit, outgoing-address checks on every redirect). Returns the parsed answer. */
export async function callApp(url: string, secretEncrypted: string, payload: Record<string, unknown>, installId: string) {
  const body = JSON.stringify(payload);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await publicFetch(url, {
      method: 'POST', signal: ctrl.signal, body,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'UBOS-Apps/1.0', 'X-UBOS-App-Install': installId, 'X-UBOS-Signature': signature(decrypt(secretEncrypted), body) },
    });
    const text = (await res.text()).slice(0, 4000);
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, json };
  } catch (e) {
    if (e instanceof HttpException) throw e;
    return { ok: false, status: 0, json: null, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}
