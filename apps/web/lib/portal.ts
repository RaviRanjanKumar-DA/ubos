import { API_URL } from './api';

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
