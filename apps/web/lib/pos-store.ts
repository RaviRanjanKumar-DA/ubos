import type { OfflineSeries } from '@ubos/shared';
import type { Cart, Receipt, SaleBody, StartData } from './pos';

/** What the counter keeps on the device (8.32): the last products and shift, bills not sent yet, and carts put aside. */
export interface SavedTill { tenant: string; workspaceId: string; data: StartData; series: OfflineSeries; savedAt: string }
export interface Unsent { clientId: string; tenant: string; workspaceId: string; body: SaleBody; receipt: Receipt; error: string | null }
export interface Held { id: string; counterId: string; at: string; note: string; cart: Cart }
type Store = 'kv' | 'unsent' | 'held';

let opened: Promise<IDBDatabase> | null = null;
const open = () => (opened ??= new Promise((ok, no) => {
  const r = indexedDB.open('ubos-counter', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('unsent', { keyPath: 'clientId' }); r.result.createObjectStore('held', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { opened = null; no(r.error); };
}));
/** Runs a few steps as one: all of them are on the disk afterwards, or none. */
async function run<T>(stores: Store[], mode: IDBTransactionMode, fn: (s: (n: Store) => IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const tx = (await open()).transaction(stores, mode, { durability: 'strict' }), r = fn((n) => tx.objectStore(n));
  return new Promise((ok, no) => { tx.oncomplete = () => ok(r ? r.result : undefined); tx.onabort = tx.onerror = () => no(tx.error); });
}

export const loadTill = () => run<SavedTill | undefined>(['kv'], 'readonly', (s) => s('kv').get('till'));
export const saveTill = (t: SavedTill) => run(['kv'], 'readwrite', (s) => { s('kv').put(t, 'till'); });
export const loadUnsent = async () => ((await run<Unsent[]>(['unsent'], 'readonly', (s) => s('unsent').getAll())) ?? []).sort((a, b) => a.body.soldAt.localeCompare(b.body.soldAt));
/** The bill and the number it used are written together, so no number is ever given twice. */
export const keepSale = (u: Unsent, till: SavedTill) => run(['kv', 'unsent'], 'readwrite', (s) => { s('unsent').put(u); s('kv').put(till, 'till'); });
export const putUnsent = (u: Unsent) => run(['unsent'], 'readwrite', (s) => { s('unsent').put(u); });
export const dropUnsent = (clientId: string) => run(['unsent'], 'readwrite', (s) => { s('unsent').delete(clientId); });
export const loadHeld = async (counterId: string) => ((await run<Held[]>(['held'], 'readonly', (s) => s('held').getAll())) ?? []).filter((h) => h.counterId === counterId);
export const putHeld = (h: Held) => run(['held'], 'readwrite', (s) => { s('held').put(h); });
export const dropHeld = (id: string) => run(['held'], 'readwrite', (s) => { s('held').delete(id); });

/** The key that makes this device the one that works at the counter. */
export function deviceKey() {
  try { const k = localStorage.getItem('ubos.counterDevice') ?? crypto.randomUUID(); localStorage.setItem('ubos.counterDevice', k); return k; } catch { return crypto.randomUUID(); }
}

/** Keeps the page and its scripts for opening without internet. */
export function keepPage() {
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/counter-sw.js', { scope: '/counter' }).then(async () => {
    const r = await navigator.serviceWorker.ready;
    const urls = [...performance.getEntriesByType('resource').map((e) => e.name), ...[...document.querySelectorAll<HTMLScriptElement>('script[src]')].map((s) => s.src), ...[...document.querySelectorAll<HTMLLinkElement>('link[href]')].map((l) => l.href)];
    r.active?.postMessage({ type: 'files', urls });
  }).catch(() => { /* the counter still works while there is internet */ });
}
