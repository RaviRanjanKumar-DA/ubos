/**
 * Slice 7.4: app marketplace. Pure helpers shared by the API and the web app: the manifest shape, app settings
 * checks, versions, and what an update asks for. Network and signing stay in the API.
 */
import { API_SCOPES, WEBHOOK_EVENTS, type ApiScope, type WebhookEvent } from './developer';

export const APP_CATEGORIES = {
  accounting: 'Accounting', communication: 'Communication', marketing: 'Marketing', productivity: 'Productivity',
  reporting: 'Reports', sales: 'Sales', support: 'Support', other: 'Other',
} as const;
export type AppCategory = keyof typeof APP_CATEGORIES;

export const APP_LIMITS = { settings: 10, actions: 5, appsPerOrganization: 20, settingLength: 500 } as const;

export type AppSettingType = 'text' | 'secret' | 'select' | 'checkbox';
export interface AppSettingDef { key: string; label: string; type: AppSettingType; options?: string[]; required?: boolean; help?: string }
export interface AppLeadAction { key: string; label: string; url: string }
export interface AppManifest {
  scopes: ApiScope[];
  events: WebhookEvent[];
  webhookUrl?: string | null;
  installUrl?: string | null;
  uninstallUrl?: string | null;
  settings: AppSettingDef[];
  leadTab?: { label: string; url: string } | null;
  leadActions: AppLeadAction[];
}

export const APP_KEY = /^[a-z][a-z0-9-]{2,39}$/;
export const SETTING_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** Every address in a manifest (each must pass the outgoing-address check in the API). */
export function manifestUrls(m: AppManifest): string[] {
  return [m.webhookUrl, m.installUrl, m.uninstallUrl, m.leadTab?.url, ...m.leadActions.map((a) => a.url)].filter((u): u is string => !!u);
}

/** Problems with a manifest, in words people can act on (empty = fine). `httpOk` allows http:// (development only). */
export function manifestProblems(m: AppManifest, httpOk = false): string[] {
  const out: string[] = [];
  const scopes = new Set(Object.keys(API_SCOPES));
  const events = new Set(Object.keys(WEBHOOK_EVENTS));
  for (const s of m.scopes) if (!scopes.has(s)) out.push(`Unknown permission ${s}`);
  for (const e of m.events) if (!events.has(e)) out.push(`Unknown event ${e}`);
  if (m.events.length && !m.webhookUrl) out.push('Events need a webhook address');
  if ((m.leadTab || m.leadActions.length) && !m.scopes.includes('leads:read')) out.push('A lead tab or lead buttons need the leads:read permission');
  for (const u of manifestUrls(m)) {
    let url: URL | null = null;
    try { url = new URL(u); } catch { /* reported below */ }
    if (!url || !(url.protocol === 'https:' || (httpOk && url.protocol === 'http:'))) out.push(`${u} must be an https:// address`);
    else if (url.username || url.password) out.push(`${u} must not contain a user name or password`);
  }
  const keys = new Set<string>();
  for (const s of m.settings) {
    if (!SETTING_KEY.test(s.key)) out.push(`Setting key ${s.key} must be lowercase letters, digits and _`);
    if (keys.has(s.key)) out.push(`Setting ${s.key} is listed twice`);
    keys.add(s.key);
    if (s.type === 'select' && !(s.options?.length)) out.push(`Setting ${s.key} needs options`);
  }
  if (m.settings.length > APP_LIMITS.settings) out.push(`At most ${APP_LIMITS.settings} settings`);
  if (m.leadActions.length > APP_LIMITS.actions) out.push(`At most ${APP_LIMITS.actions} lead buttons`);
  const actionKeys = new Set(m.leadActions.map((a) => a.key));
  if (actionKeys.size !== m.leadActions.length) out.push('Lead button keys must be different');
  return out;
}

/**
 * Checks what an admin typed for an app's settings. Returns plain values and secret values separately
 * (secrets are stored encrypted and never sent back to the screen). A secret left empty keeps its old value.
 */
export function checkAppSettings(defs: readonly AppSettingDef[], input: Record<string, unknown>, oldSecrets: Record<string, string> = {}) {
  const plain: Record<string, string | boolean> = {};
  const secrets: Record<string, string> = {};
  const errors: string[] = [];
  for (const d of defs) {
    const v = input[d.key];
    if (d.type === 'checkbox') { plain[d.key] = v === true; continue; }
    const text = typeof v === 'string' ? v.trim() : '';
    if (text.length > APP_LIMITS.settingLength) { errors.push(`${d.label} is too long`); continue; }
    if (d.type === 'secret') {
      const value = text || oldSecrets[d.key] || '';
      if (d.required && !value) errors.push(`${d.label} is required`);
      if (value) secrets[d.key] = value;
      continue;
    }
    if (d.type === 'select' && text && !d.options?.includes(text)) { errors.push(`${d.label}: choose one of the options`); continue; }
    if (d.required && !text) errors.push(`${d.label} is required`);
    if (text) plain[d.key] = text;
  }
  return { plain, secrets, errors };
}

/** 1.2.10 > 1.2.9. Non-numbers count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** What a newer version asks for beyond what the admin already agreed to (empty lists = it can update by itself). */
export function updateAsks(granted: { scopes: readonly string[]; events: readonly string[] }, next: AppManifest) {
  return {
    scopes: next.scopes.filter((s) => !granted.scopes.includes(s)),
    events: next.events.filter((e) => !granted.events.includes(e)),
  };
}

/** Plain words for the consent screen. */
export const scopeText = (s: string) => API_SCOPES[s as ApiScope] ?? s;
export const eventText = (e: string) => WEBHOOK_EVENTS[e as WebhookEvent] ?? e;
