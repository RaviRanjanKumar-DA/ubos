'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Field, Input, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { deviceLanguage, setLanguage, t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import { POS, send, when } from '@/lib/pos';
import { Counter } from './Counter';
import { useTill, type Till } from './useTill';

const Box = ({ title, children }: { title: string; children: ReactNode }) => <main className="grid min-h-dvh place-items-center bg-background p-4 text-foreground"><div className="w-full max-w-md rounded-lg border border-border bg-card p-6"><h1 className="mt-0 mb-4 text-xl">{title}</h1>{children}</div></main>;

/** Opens the counter: one tab per device, a shift with its drawer, then selling. */
export function CounterStart() {
  const [ready, setReady] = useState(false), [taken, setTaken] = useState(false), [id, setId] = useState<string | null>(null);
  useEffect(() => {
    setLanguage(deviceLanguage());
    setId(new URLSearchParams(window.location.search).get('counter'));
    // Two tabs would give the same number to two bills, so only one may be the counter.
    let free = () => {}, live = true;
    if (!navigator.locks) { setReady(true); return; }
    navigator.locks.request('ubos-counter', { ifAvailable: true }, (lock) => {
      if (!live) return;
      if (!lock) { setTaken(true); return; }
      setReady(true);
      return new Promise<void>((done) => { free = done; });
    });
    return () => { live = false; free(); };
  }, []);
  if (taken) return <Box title={t('The counter is open in another tab')}><p>{t('Go on in that tab, or close it and load this page again.')}</p><Button onClick={() => window.location.reload()}>{t('Load again')}</Button></Box>;
  return ready ? <Opened id={id} /> : null;
}

function Opened({ id }: { id: string | null }) {
  const till = useTill(id), { stage, data } = till;
  if (stage === 'till' && data) return <Counter till={till} />;
  if (stage === 'signin') return <Box title={t('Please sign in')}><p>{t('Sign in, then open the counter again.')}</p><Link href="/login" className="btn">{t('Sign in')}</Link></Box>;
  if (stage === 'pick') return <Box title={t('Choose a counter')}><Message kind="error">{till.error}</Message><p>{t('Open the counter from the list of counters.')}</p><Link href="/app/pos" className="btn">{t('To the counters')}</Link></Box>;
  if (stage === 'offline-closed') return <Box title={t('No internet')}><p>{t('A shift has to be opened with internet. After that the counter works without it.')}</p><Button onClick={() => till.refresh()}>{t('Try once more')}</Button></Box>;
  if (stage === 'open' && data) return <OpenShift till={till} />;
  if (stage === 'elsewhere' && data) return <Elsewhere till={till} />;
  return <Box title={t('One moment…')}><p className="muted">{t('Loading…')}</p></Box>;
}

function OpenShift({ till }: { till: Till }) {
  const [cash, setCash] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), c = till.data!.counter;
  const open = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await send(`${POS}/counters/${c.id}/open`, { device: till.device, openingPaise: toPaise(cash || '0') ?? 0 }, 'POST', till.till!.workspaceId); await till.refresh(); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Box title={t('Open {name}', { name: c.name })}>
      <form className="flex flex-col gap-4" onSubmit={open}>
        <Field label={t('Cash in the drawer now (₹)')} hint={t('What you start with, for giving change.')}><Input autoFocus inputMode="decimal" className="h-11 text-lg" value={cash} placeholder="0" onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
        <Message kind="error">{err}</Message>
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{t('Open the shift')}</Button><Link href="/app/pos" className="btn ghost">{t('Back')}</Link></div>
      </form>
    </Box>
  );
}

function Elsewhere({ till }: { till: Till }) {
  const [err, setErr] = useState(''), s = till.data!.shift!;
  const move = async () => { setErr(''); try { await send(`${POS}/shifts/${s.id}/take`, { device: till.device }, 'POST', till.till!.workspaceId); await till.refresh(); } catch (x) { setErr(errorText(x)); } };
  return (
    <Box title={t('{name} is open on another device', { name: till.data!.counter.name })}>
      <p>{t('Opened by {name}, {when}.', { name: s.by, when: when(s.openedAt) })}</p>
      {s.canTake ? <><p className="text-sm">{t('You can go on here. If the other device still has bills that were not sent, let it send them first.')}</p><Message kind="error">{err}</Message><div className="flex gap-2"><Button onClick={move}>{t('Go on here')}</Button><Link href="/app/pos" className="btn ghost">{t('Back')}</Link></div></> : <Link href="/app/pos" className="btn">{t('Back')}</Link>}
    </Box>
  );
}
