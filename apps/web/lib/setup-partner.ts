import type { ServiceStatus } from '@ubos/shared';
import { API_URL } from './api';
import type { ThreadMessage, ThreadPaper } from './services';

/** The setup partner's own session on this device (never the staff, customer or reseller-partner session). */
const KEY = 'ubos.setup-partner';
export const setupToken = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v: string) { try { localStorage.setItem(KEY, v); } catch { /* private window */ } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } },
};

export interface Work {
  id: string; number: string; title: string; customer: string; status: ServiceStatus; feePaise: number; commissionPaise: number; feePaid: boolean; commissionPaid: boolean; createdAt: string; doneAt: string | null;
  reference: string | null; closedNote: string | null; moves: ServiceStatus[];
}
export interface WorkDetail extends Work { open: boolean; writable: boolean; contact: { name: string; email: string; mobile: string | null } | null; note: string | null; messages: ThreadMessage[]; papers: ThreadPaper[] }

export class SetupPartnerError extends Error { constructor(message: string, public status: number) { super(message); } }

async function send(path: string, init: RequestInit) {
  const token = setupToken.get();
  const res = await fetch(`${API_URL}/service-partner/v1${path}`, { ...init, headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
    .catch(() => { throw new SetupPartnerError('Could not reach the server. Check your internet and try again.', 0); });
  if (res.status === 401 && token) setupToken.clear();
  if (!res.ok) { const b = (await res.json().catch(() => ({}))) as { message?: string }; throw new SetupPartnerError(b.message ?? 'Something went wrong', res.status); }
  return res;
}

export const setupApi = async <T,>(path: string, body?: unknown) =>
  (await send(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<T>;
export const setupFile = async (path: string) => (await send(path, {})).blob();
export const setupUpload = (path: string, f: File) => send(path, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([f], { type: 'application/octet-stream' }) });
