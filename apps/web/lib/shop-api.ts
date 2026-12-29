import { PUBLIC_API } from './public-api';
import type { ShopPlace } from './shop';

/** A refusal in words the buyer can read. */
export class ShopError extends Error { constructor(message: string, public status: number) { super(message); } }
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${PUBLIC_API}/public/store/${path}`, { cache: 'no-store', ...init }), d = await r.json().catch(() => null);
  if (!r.ok) throw r.status < 500 && d?.message ? new ShopError(d.message, r.status) : new Error(`Shop answer ${r.status}`);
  return d as T;
}
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export const shopPost = <T,>(p: ShopPlace, what: 'quote' | 'order', body: unknown) => call<T>(`${encodeURIComponent(p.org)}/${p.slug}/${what}`, json(body));
export const readOrder = <T,>(p: ShopPlace, token: string) => call<T>(`${encodeURIComponent(p.org)}/o/${encodeURIComponent(token)}`);
export const orderPost = (p: ShopPlace, token: string, what: 'cancel' | 'return', body: unknown = {}) => call<unknown>(`${encodeURIComponent(p.org)}/o/${encodeURIComponent(token)}/${what}`, json(body));
