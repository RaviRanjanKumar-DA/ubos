// The customer portal as the business's own app (8.35): says so when there is no internet, and shows notifications.
// Nothing private is kept here. A push carries no text; the news is fetched from UBOS with this phone's own secret.
const org = decodeURIComponent(new URL(self.registration.scope).pathname.split('/')[2] ?? ''), home = `/portal/${encodeURIComponent(org)}`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const OFFLINE = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No internet</title><body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;padding:24px;text-align:center;color:#1f2937"><div><h1 style="font-size:20px">No internet</h1><p>Check your connection and try again.</p><p><a href="" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1f2937;color:#fff;text-decoration:none">Try again</a></p></div></body></html>';
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate' || e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});

self.addEventListener('push', (e) => e.waitUntil((async () => {
  const device = await (await caches.open('ubos-portal-app')).match(`/__device/${org}`).then((r) => r?.json()).catch(() => null);
  let got = null;
  if (device) got = await fetch(`${device.url}/waiting`, { headers: { Authorization: `Device ${device.secret}` } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const show = (title, body, tag, tab) => self.registration.showNotification(title, { body, tag, icon: device?.icon, data: { tab } });
  // Browsers want something on the screen for every push, also when the news was already read.
  if (!got?.news?.length) return show(got?.name ?? device?.name ?? 'Your account', 'Open the app to see what is new.', 'news', 'news');
  for (const n of got.news) await show(n.tab === 'news' ? n.title : `${got.name}: ${n.title}`, n.body, n.id, n.tab);
})()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = `${home}?tab=${encodeURIComponent(e.notification.data?.tab ?? 'news')}`;
  e.waitUntil((async () => {
    const mine = (await self.clients.matchAll({ type: 'window' })).find((c) => new URL(c.url).pathname === home);
    if (mine) try { await (await mine.navigate(url))?.focus(); return; } catch { /* opened anew below */ }
    await self.clients.openWindow(url);
  })());
});
