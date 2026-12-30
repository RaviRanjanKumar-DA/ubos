'use client';

import { useEffect, useState } from 'react';
import { portalApi } from '@/lib/portal';
import { alreadyOn, canNotify, isApple, isInstalled, startApp, switchOffHere, switchOn, type AppLook } from '@/lib/portal-app';
import type { NewsRow } from './PortalNews';

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

/** What is new for this customer, when the business has an app of its own. */
export function usePortalNews(org: string, on: boolean) {
  const [rows, setRows] = useState<NewsRow[]>([]);
  useEffect(() => {
    if (!on) return;
    const load = () => { if (document.visibilityState === 'visible') portalApi<NewsRow[]>(org, '/app/news').then(setRows).catch(() => undefined); };
    load(); document.addEventListener('visibilitychange', load);
    return () => document.removeEventListener('visibilitychange', load);
  }, [org, on]);
  return rows;
}

/** Put the portal on the phone, and get notifications (8.35). */
export function PortalAppCard({ org }: { org: string }) {
  const later = `ubos.portal.later.${org}`;
  const [look, setLook] = useState<AppLook | null>(null), [ask, setAsk] = useState<InstallEvent | null>(null);
  const [state, setState] = useState<'on' | 'off' | null>(null), [installed, setInstalled] = useState(true), [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => {
    const catchIt = (e: Event) => { e.preventDefault(); setAsk(e as InstallEvent); }, done = () => { setAsk(null); setInstalled(true); };
    window.addEventListener('beforeinstallprompt', catchIt); window.addEventListener('appinstalled', done);
    setInstalled(isInstalled());
    try { setHidden(Date.now() - Number(localStorage.getItem(later) ?? 0) < 30 * 86_400_000); } catch { setHidden(false); }
    if (isInstalled()) portalApi(org, '/app/opened', { method: 'POST' }).catch(() => undefined);
    if ('serviceWorker' in navigator) startApp(org).catch(() => undefined);
    portalApi<AppLook>(org, '/app').then(async (l) => { setLook(l); setState((await alreadyOn(org, l).catch(() => false)) ? 'on' : 'off'); }).catch(() => undefined);
    return () => { window.removeEventListener('beforeinstallprompt', catchIt); window.removeEventListener('appinstalled', done); };
  }, [org, later]);

  if (!look || !state) return null;
  const apple = !installed && isApple(), install = !installed && !!ask, notify = canNotify() && state === 'off' && Notification.permission !== 'denied';
  const run = async (work: () => Promise<void>) => { setBusy(true); setErr(''); try { await work(); } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); } setBusy(false); };
  if (state === 'on' && !install && !apple) return <p className="small muted m-0 mb-3">Notifications are on for this phone. <button className="btn sm ghost" disabled={busy} onClick={() => run(async () => { await switchOffHere(org); setState('off'); })}>Switch off</button></p>;
  if (hidden || (!install && !apple && !notify)) return null;
  return (
    <section className="portal-card mb-3" aria-label="App">
      <b>{installed ? 'Know at once when something is new' : `${look.name} on your phone`}</b>
      <p className="small muted mt-1 mb-2">{installed ? 'A new bill, an answer or a message shows up on your phone.' : 'Open it from your home screen like any other app. No app store needed.'}</p>
      {apple && <p className="small mt-0 mb-2">On an iPhone or iPad: press Share at the bottom of Safari, then “Add to Home Screen”. Sign in there once with a code.</p>}
      {err && <div className="error">{err}</div>}
      <div className="flex flex-wrap gap-2">
        {install && <button className="btn sm" disabled={busy} onClick={() => run(async () => { await ask.prompt(); await ask.userChoice; setAsk(null); })}>Install the app</button>}
        {notify && <button className={`btn sm ${install ? 'outline' : ''}`} disabled={busy} onClick={() => run(async () => { await switchOn(org, look); setState('on'); })}>{busy ? 'One moment…' : 'Switch on notifications'}</button>}
        <button className="btn sm ghost" onClick={() => { try { localStorage.setItem(later, String(Date.now())); } catch { /* private window */ } setHidden(true); }}>Not now</button>
      </div>
    </section>
  );
}
