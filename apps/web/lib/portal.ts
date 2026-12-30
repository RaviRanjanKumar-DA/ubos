import { api, ApiError, API_URL, apiUpload, session } from './api';

/** These stand in place of an organization's address: the same screens for people who work here, with the staff session. */
export const STAFF = '@staff', TEAM = '@team';
const STAFF_BASE: Record<string, string> = { [STAFF]: '/api/v1/training/my', [TEAM]: '/api/v1' };
async function staffApi<T>(org: string, path: string, init: { method?: string; body?: unknown; file?: Blob; keepalive?: boolean }): Promise<T> {
  const url = `${STAFF_BASE[org]}${path}`, s = session.get();
  // The page is going away: only this kind of request still arrives.
  if (init.keepalive && document.visibilityState === 'hidden') return fetch(API_URL + url, { method: init.method, keepalive: true, credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-UBOS-CSRF': '1', ...(s ? { 'X-Tenant': s.tenant } : {}) }, body: JSON.stringify(init.body) }).then((r) => { if (!r.ok) throw new PortalError('Something went wrong', r.status); return r.json() as Promise<T>; });
  try { return await (init.file ? apiUpload<T>(url, new Blob([init.file], { type: 'application/octet-stream' })) : api<T>(url, { method: init.method, body: init.body })); }
  catch (e) { throw e instanceof ApiError ? new PortalError(e.message, e.status, e.code) : new PortalError('Could not reach the server. Check your internet and try again.', 0); }
}

/** The customer portal's own session: a token per organization kept on this device (never the staff session). */
const KEY = (org: string) => `ubos.portal.${org}`;
export const portalToken = {
  get(org: string) { try { return localStorage.getItem(KEY(org)); } catch { return null; } },
  set(org: string, t: string) { try { localStorage.setItem(KEY(org), t); } catch { /* private window */ } },
  clear(org: string) { try { localStorage.removeItem(KEY(org)); } catch { /* ignore */ } },
};

export class PortalError extends Error { constructor(message: string, public status: number, public code?: string) { super(message); } }

/** Calls /portal/v1/<org><path> with the customer's token (`cookies`: also the browser's mark that videos are tied to, 8.17). A 401 clears the token so the page shows sign-in. */
export async function portalApi<T>(org: string, path: string, init: { method?: string; body?: unknown; file?: Blob; blob?: boolean; keepalive?: boolean; cookies?: boolean } = {}): Promise<T> {
  if (org in STAFF_BASE) return staffApi<T>(org, path, init);
  const token = portalToken.get(org);
  const res = await fetch(`${API_URL}/portal/v1/${encodeURIComponent(org)}${path}`, {
    method: init.method ?? 'GET', keepalive: init.keepalive, credentials: init.cookies ? 'include' : 'same-origin',
    headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : init.file ? { 'Content-Type': 'application/octet-stream' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : init.file,
  }).catch(() => { throw new PortalError('Could not reach the server. Check your internet and try again.', 0); });
  if (res.status === 401 && token) portalToken.clear(org);
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    throw new PortalError(b.message ?? 'Something went wrong', res.status, b.code);
  }
  return (init.blob ? res.blob() : res.json()) as Promise<T>;
}
