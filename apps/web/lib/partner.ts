import { API_URL } from './api';

/** The partner portal's own session: a token per organization on this device (never the staff or customer session). */
const KEY = (org: string) => `ubos.partner.${org}`;
export const partnerToken = {
  get(org: string) { try { return localStorage.getItem(KEY(org)); } catch { return null; } },
  set(org: string, t: string) { try { localStorage.setItem(KEY(org), t); } catch { /* private window */ } },
  clear(org: string) { try { localStorage.removeItem(KEY(org)); } catch { /* ignore */ } },
};

export class PartnerError extends Error { constructor(message: string, public status: number, public code?: string) { super(message); } }

/** Calls /partner/v1/<org><path> with the partner's token. A 401 clears the token so the page shows sign-in. */
export async function partnerApi<T>(org: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = partnerToken.get(org);
  const res = await fetch(`${API_URL}/partner/v1/${encodeURIComponent(org)}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  }).catch(() => { throw new PartnerError('Could not reach the server. Check your internet and try again.', 0); });
  if (res.status === 401 && token) partnerToken.clear(org);
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    throw new PartnerError(b.message ?? 'Something went wrong', res.status, b.code);
  }
  return res.json() as Promise<T>;
}
