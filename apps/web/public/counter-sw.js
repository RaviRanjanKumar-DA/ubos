// Keeps the shop counter (/counter) working without internet (8.32). It holds the page and its scripts, never an
// answer of the API: products and unsent bills are kept by the page itself.
const CACHE = 'ubos-counter-1';
const kept = (url) => url.origin === location.origin && (url.pathname.startsWith('/_next/static/') || url.pathname === '/icon.svg');

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('ubos-counter-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

/** The page sends the list of files it is made of: they are kept, those of older versions go. */
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'files' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE), want = [...new Set(e.data.urls)].map((u) => new URL(u, location.origin)).filter(kept).slice(0, 300).map((u) => u.href);
    const have = new Set((await cache.keys()).map((r) => r.url));
    const page = await fetch('/counter', { cache: 'reload' });
    if (page.ok && !page.redirected) await cache.put('/counter', page);
    await Promise.all(want.filter((u) => !have.has(u)).map((u) => cache.add(u)));
    const keep = new Set([...want, new URL('/counter', location.origin).href]);
    for (const u of have) if (!keep.has(u)) await cache.delete(u);
    e.source?.postMessage({ type: 'ready' });
  })().catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate' && url.pathname === '/counter') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try { return await fetch(e.request, { signal: AbortSignal.timeout(6000) }); }
      catch { return (await cache.match('/counter')) ?? Response.error(); }
    })());
  } else if (kept(url)) e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(e.request)) ?? fetch(e.request)));
});
