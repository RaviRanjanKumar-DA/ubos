'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { ShopPlace } from './shop';

/** The cart and the links of earlier orders live in the visitor's own browser, per shop. */
export interface CartItem { id: string; qty: number }
export interface PastOrder { token: string; at: string }
const cartKey = (p: ShopPlace) => `shop-cart:${p.org}/${p.slug}`, pastKey = (p: ShopPlace) => `shop-orders:${p.org}/${p.slug}`;
const listeners = new Set<() => void>(), memory = new Map<string, string>(); // memory: when the browser keeps nothing
const get = (k: string) => { try { return localStorage.getItem(k) ?? memory.get(k) ?? '[]'; } catch { return memory.get(k) ?? '[]'; } };
const set = (k: string, v: unknown) => { const s = JSON.stringify(v); memory.set(k, s); try { localStorage.setItem(k, s); } catch { /* kept in memory */ } listeners.forEach((f) => f()); };
const read = <T,>(s: string): T[] => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; } };
const subscribe = (f: () => void) => { listeners.add(f); window.addEventListener('storage', f); return () => { listeners.delete(f); window.removeEventListener('storage', f); }; };

export function useCart(place: ShopPlace) {
  const k = cartKey(place), raw = useSyncExternalStore(subscribe, () => get(k), () => null);
  const items = read<CartItem>(raw ?? '[]').filter((i) => typeof i?.id === 'string' && i.qty > 0);
  /** 0 takes it out. */
  const put = useCallback((id: string, qty: number) => { const now = read<CartItem>(get(k)), rest = now.filter((i) => i.id !== id); set(k, qty <= 0 ? rest : now.some((i) => i.id === id) ? now.map((i) => (i.id === id ? { id, qty: Math.min(qty, 1000) } : i)) : [...rest, { id, qty: Math.min(qty, 1000) }].slice(-50)); }, [k]);
  const clear = useCallback(() => set(k, []), [k]);
  return { ready: raw !== null, items, count: items.reduce((n, i) => n + i.qty, 0), put, clear };
}
export function usePastOrders(place: ShopPlace) {
  const k = pastKey(place), raw = useSyncExternalStore(subscribe, () => get(k), () => null);
  const add = useCallback((token: string) => { const now = read<PastOrder>(get(k)); if (!now.some((x) => x.token === token)) set(k, [{ token, at: new Date().toISOString() }, ...now].slice(0, 20)); }, [k]);
  return { past: read<PastOrder>(raw ?? '[]').filter((x) => /^[\w-]{20,64}$/.test(x?.token)), add };
}
