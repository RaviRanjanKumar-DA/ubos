import { HttpException } from '../../http/exceptions';
import { assertPublicUrl, publicFetch, type IntegrationConfig } from '../integration-runtime';

const base = (cfg: IntegrationConfig) => (cfg.values.apiBase || 'https://graph.facebook.com/v25.0').replace(/\/$/, '');
const bearer = (cfg: IntegrationConfig) => `Bearer ${cfg.values.accessToken ?? ''}`;
const enc = encodeURIComponent;

/** WhatsApp said no, or did not answer. `metaCode` is Meta's number for the reason. */
export class WaRefused extends HttpException {
  constructor(message: string, readonly metaCode: number | null, /** It may have been sent all the same: never send again by itself. */ readonly unclear = false, code = 'WHATSAPP_REFUSED') {
    super({ code, message }, 502);
  }
}
const notReached = (e: unknown) => {
  const cause = (e as { cause?: { code?: string } })?.cause?.code;
  return new WaRefused(`WhatsApp could not be reached: ${e instanceof Error ? e.message : e}`, null, !['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(cause ?? ''), 'WHATSAPP_UNREACHABLE');
};
interface MetaError { error?: { message?: string; code?: number; error_user_msg?: string; error_data?: { details?: string } } }
const why = (b: MetaError, status: number) => b.error?.error_user_msg ?? b.error?.error_data?.details ?? b.error?.message ?? `HTTP ${status}`;

/** One call to Meta's Graph API with the organization's own token. */
export async function graphCall<T>(cfg: IntegrationConfig, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const url = `${base(cfg)}/${path}`;
  await assertPublicUrl(url);
  const res = await publicFetch(url, { method, signal: AbortSignal.timeout(20_000), headers: { Authorization: bearer(cfg), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch((e) => { throw notReached(e); });
  const b = (await res.json().catch(() => ({}))) as MetaError;
  if (!res.ok || b.error) throw new WaRefused(`Meta refused it: ${why(b, res.status)}`, b.error?.code ?? null);
  return b as T;
}

/** Sends one message; returns WhatsApp's message id. */
export async function graphSend(cfg: IntegrationConfig, payload: Record<string, unknown>) {
  const url = `${base(cfg)}/${enc(cfg.values.phoneNumberId ?? '')}/messages`;
  await assertPublicUrl(url);
  const res = await publicFetch(url, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { Authorization: bearer(cfg), 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }) }).catch((e) => { throw notReached(e); });
  const b = (await res.json().catch(() => ({}))) as MetaError & { messages?: { id: string }[] };
  if (!res.ok || !b.messages?.[0]?.id) throw new WaRefused(`WhatsApp refused the message: ${b.error?.message ?? `HTTP ${res.status}`}`, b.error?.code ?? null, res.status >= 500 && !b.error);
  return b.messages[0].id;
}

/** Puts a file on WhatsApp's servers for 30 days; returns its id. */
export async function graphUpload(cfg: IntegrationConfig, file: Buffer, type: string, name: string) {
  const url = `${base(cfg)}/${enc(cfg.values.phoneNumberId ?? '')}/media`;
  await assertPublicUrl(url);
  const form = new FormData();
  form.set('messaging_product', 'whatsapp'); form.set('type', type);
  form.set('file', new Blob([new Uint8Array(file)], { type }), name);
  const res = await publicFetch(url, { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { Authorization: bearer(cfg) }, body: form }).catch((e) => { throw notReached(e); });
  const b = (await res.json().catch(() => ({}))) as MetaError & { id?: string };
  if (!res.ok || !b.id) throw new WaRefused(`WhatsApp refused the file: ${why(b, res.status)}`, b.error?.code ?? null);
  return b.id;
}

/** A sample file for a template that Meta checks: returns the handle to put in the approval request. */
export async function graphSample(cfg: IntegrationConfig, file: Buffer, type: string, name: string) {
  const app = /^\d{5,20}$/.test(cfg.values.appId ?? '') ? cfg.values.appId : (await graphCall<{ id?: string }>(cfg, 'GET', 'app')).id;
  if (!app) throw new WaRefused('Add the App ID in Integrations → WhatsApp Cloud API first', null);
  const s = await graphCall<{ id: string }>(cfg, 'POST', `${enc(app)}/uploads?file_name=${enc(name)}&file_length=${file.length}&file_type=${enc(type)}`);
  const url = `${base(cfg)}/${s.id}`;
  await assertPublicUrl(url);
  const res = await publicFetch(url, { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { Authorization: `OAuth ${cfg.values.accessToken ?? ''}`, file_offset: '0', 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(file) }).catch((e) => { throw notReached(e); });
  const b = (await res.json().catch(() => ({}))) as MetaError & { h?: string };
  if (!res.ok || !b.h) throw new WaRefused(`Meta refused the file: ${why(b, res.status)}`, b.error?.code ?? null);
  return b.h;
}

/** Meta gives a link for a customer's file. The token goes only to Meta's own servers. */
function metaHost(cfg: IntegrationConfig, link: string) {
  try {
    const u = new URL(link), own = new URL(base(cfg));
    return u.origin === own.origin || (u.protocol === 'https:' && /(^|\.)(facebook\.com|fbcdn\.net|fbsbx\.com|whatsapp\.net|whatsapp\.com)$/i.test(u.hostname));
  } catch { return false; }
}
/** Reads a file a customer sent. Null when it is over `max` bytes. */
export async function graphDownload(cfg: IntegrationConfig, mediaId: string, max: number): Promise<{ data: Buffer; type: string } | null> {
  const m = await graphCall<{ url?: string; mime_type?: string; file_size?: number }>(cfg, 'GET', enc(mediaId));
  if (!m.url || !metaHost(cfg, m.url)) throw new WaRefused('Meta gave no usable address for the file', null);
  if ((m.file_size ?? 0) > max) return null;
  const res = await publicFetch(m.url, { signal: AbortSignal.timeout(60_000), headers: { Authorization: bearer(cfg), 'User-Agent': 'UBOS/1.0' } }).catch((e) => { throw notReached(e); });
  if (!res.ok || !res.body) throw new WaRefused(`The file could not be read (HTTP ${res.status})`, null);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) { size += part.length; if (size > max) return null; parts.push(part); }
  return { data: Buffer.concat(parts), type: (m.mime_type ?? 'application/octet-stream').split(';')[0].trim().toLowerCase() };
}
