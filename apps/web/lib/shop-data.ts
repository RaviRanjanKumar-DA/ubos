import { PUBLIC_API } from './public-api';
import type { ShopData } from './shop';

// Kept for a moment in memory: visitors come in bursts, and prices and stock are checked again when somebody orders.
const KEEP_MS = 20_000, MAX = 300, kept = new Map<string, { at: number; v: Promise<unknown> }>();
function load<T>(path: string): Promise<T | null> {
  const old = kept.get(path);
  if (old && Date.now() - old.at < KEEP_MS) return old.v as Promise<T | null>;
  if (kept.size >= MAX) kept.delete(kept.keys().next().value!);
  const v = fetch(`${PUBLIC_API}/public/store/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(async (r) => {
    if (r.ok) return r.json();
    if (r.status >= 500) throw new Error(`Shop answer ${r.status}`);
    return null;
  });
  kept.delete(path); kept.set(path, { at: Date.now(), v }); v.catch(() => kept.delete(path));
  return v as Promise<T | null>;
}
const part = (s: string) => encodeURIComponent((() => { try { return decodeURIComponent(s); } catch { return s; } })());
export const readShop = (org: string, slug: string) => load<ShopData>(`${part(org)}/${part(slug)}`);
export const readProduct = (org: string, slug: string, id: string) => load<{ description: string | null; madeIn: string | null; gstBp: number }>(`${part(org)}/${part(slug)}/product/${part(id)}`);
