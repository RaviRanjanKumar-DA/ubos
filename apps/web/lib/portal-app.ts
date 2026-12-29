import { API_URL } from './api';
import { portalApi } from './portal';

/** The customer's phone and the business's own app (8.35): installing and notifications. Browser only. */
export interface AppLook { name: string; title: string; color: string; icon: string; pushKey: string }
const home = (org: string) => `/portal/${encodeURIComponent(org)}`;
const base = (org: string) => `${API_URL}/portal/v1/${encodeURIComponent(org)}/app`;
const kept = () => caches.open('ubos-portal-app');

export const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canNotify = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && 'caches' in window;
export const startApp = (org: string) => navigator.serviceWorker.register('/portal-sw.js', { scope: home(org) });

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
/** Tells UBOS where this phone can be reached, and keeps the secret for the sleeping app. */
async function announce(org: string, look: AppLook, sub: PushSubscription) {
  const { secret } = await portalApi<{ secret: string }>(org, '/app/push', { method: 'PUT', body: { endpoint: sub.endpoint } });
  await (await kept()).put(`/__device/${org}`, new Response(JSON.stringify({ url: base(org), secret, name: look.name, icon: `${base(org)}/icon/192?v=${encodeURIComponent(look.icon)}` })));
}
/** True when this phone already gets notifications; its address is sent again, because browsers change it now and then. */
export async function alreadyOn(org: string, look: AppLook) {
  if (!canNotify() || Notification.permission !== 'granted') return false;
  const sub = await (await startApp(org)).pushManager.getSubscription();
  if (sub) await announce(org, look, sub);
  return !!sub;
}
export async function switchOn(org: string, look: AppLook) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this page. Allow them in the settings of your phone or browser.');
  await startApp(org);
  const { pushManager } = await navigator.serviceWorker.ready, options = { userVisibleOnly: true, applicationServerKey: bytes(look.pushKey) };
  // An old subscription with another key has to go first.
  const sub = await pushManager.subscribe(options).catch(async () => { await (await pushManager.getSubscription())?.unsubscribe(); return pushManager.subscribe(options); })
    .catch(() => { throw new Error('This browser does not take notifications here. Open the page in a normal window, not a private one.'); });
  await announce(org, look, sub);
}
/** `tell` is false on sign out: that ends it on the server by itself. */
export async function switchOffHere(org: string, tell = true) {
  try {
    if (!canNotify()) return;
    if (tell) await portalApi(org, '/app/push', { method: 'DELETE' });
    await (await (await navigator.serviceWorker.getRegistration(home(org)))?.pushManager.getSubscription())?.unsubscribe();
    await (await kept()).delete(`/__device/${org}`);
  } catch { /* the server forgets the phone by itself */ }
}
