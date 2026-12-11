import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isMetadataClientId, validRedirectUri } from '@ubos/shared';
import type { DbService } from '../../common/db.service';
import { publicFetch } from '../../common/ssrf';
import { apiBase } from '../connected/providers';

export const ACCESS_TTL_MS = 60 * 60_000; // 1 hour
export const REFRESH_TTL_MS = 30 * 86_400_000; // 30 days, renewed on each use
export const CODE_TTL_MS = 5 * 60_000;
export const REQUEST_TTL_MS = 10 * 60_000;

export const issuer = () => apiBase();
/** What a token is for: an AI assistant's MCP address (6.8) or the UBOS browser extension's API (6.10). */
export type ResourceKind = 'mcp' | 'ext';
export const resourceFor = (slug: string, kind: ResourceKind = 'mcp') => `${apiBase()}/${kind}/${slug}`;
export const resourceMetadataUrl = (slug: string, kind: ResourceKind = 'mcp') => `${apiBase()}/.well-known/oauth-protected-resource/${kind}/${slug}`;
/** Prisma filters that keep the two kinds of connection apart (a slug never holds a slash). */
export const onlyKind = (slug: string, kind: ResourceKind) => (kind === 'ext' ? { resource: { endsWith: `/ext/${slug}` } } : { NOT: { resource: { endsWith: `/ext/${slug}` } } });
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const newToken = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

/** PKCE S256: base64url(sha256(verifier)) must equal the challenge sent at the start. */
export function pkceOk(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The organization and kind of a resource address of this server (`<api>/mcp/<slug>` or `<api>/ext/<slug>`), or null. */
export function parseResource(resource: string | null | undefined): { slug: string; kind: ResourceKind } | null {
  if (!resource) return null;
  const r = resource.replace(/\/$/, '');
  for (const kind of ['mcp', 'ext'] as const) {
    const base = `${apiBase()}/${kind}/`.toLowerCase();
    if (!r.toLowerCase().startsWith(base)) continue;
    const slug = r.slice(base.length);
    return /^[a-z0-9-]{2,60}$/i.test(slug) ? { slug: slug.toLowerCase(), kind } : null;
  }
  return null;
}
export const kindOf = (resource: string | null | undefined): ResourceKind => parseResource(resource)?.kind ?? 'mcp';
export const slugOfResource = (resource: string | null | undefined) => (parseResource(resource)?.kind === 'mcp' ? parseResource(resource)!.slug : null);

export interface ClientInfo { clientId: string; name: string; redirectUris: string[] }

/**
 * A client registered here (dynamic registration), or one whose client id is an https address of its metadata
 * document (fetched through the SSRF guard, small, client_id must match the address). Cached for a day.
 */
export async function findClient(db: DbService, clientId: string): Promise<ClientInfo | null> {
  if (!clientId || clientId.length > 300) return null;
  const p = db.platform;
  const known = await p.oAuthClient.findUnique({ where: { clientId } });
  if (known && (known.kind !== 'cimd' || (known.fetchedAt && Date.now() - known.fetchedAt.getTime() < 86_400_000))) return known;
  if (!isMetadataClientId(clientId)) return known ?? null;
  try {
    const res = await publicFetch(clientId, { redirect: 'manual', signal: AbortSignal.timeout(5_000), headers: { Accept: 'application/json' } });
    if (res.status !== 200) return known ?? null;
    const text = await res.text();
    if (text.length > 10_000) return null;
    const doc = JSON.parse(text) as { client_id?: string; client_name?: string; redirect_uris?: unknown; client_uri?: string };
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    const uris = doc.redirect_uris.filter((u): u is string => typeof u === 'string' && validRedirectUri(u)).slice(0, 10);
    if (!uris.length) return null;
    const name = clientName(doc.client_name, new URL(clientId).hostname);
    return await p.oAuthClient.upsert({ where: { clientId }, create: { clientId, name, redirectUris: uris, kind: 'cimd', uri: typeof doc.client_uri === 'string' ? doc.client_uri.slice(0, 300) : null, fetchedAt: new Date() }, update: { name, redirectUris: uris, fetchedAt: new Date() } });
  } catch { return known ?? null; }
}

/** Names come from the assistant itself, so they are shown as plain text, short, with no control characters. */
export function clientName(raw: unknown, fallback: string) {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 60) : '';
  return s || fallback;
}
