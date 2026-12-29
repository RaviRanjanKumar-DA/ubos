'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { toPaise } from '@/lib/money';
import { POS, send, type ShiftReport } from '@/lib/pos';
import { t } from '@/lib/i18n';
import { ShiftNumbers, ShiftSheet } from './ShiftNumbers';

/** Cash in and out, the numbers so far, and counting the drawer at the end. */
export function ShiftWindow({ shiftId, workspaceId, unsent, onClose, onClosed, print }: { shiftId: string; workspaceId: string; unsent: number; onClose: () => void; onClosed: () => void; print: (what: ReactNode, paper: string) => void }) {
  const [r, setR] = useState<ShiftReport | null>(null), [part, setPart] = useState<'now' | 'cash' | 'end'>('now'), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [f, setF] = useState({ kind: 'out', amount: '', reason: '', counted: '', note: '' });
  const load = useCallback(() => api<ShiftReport>(`${POS}/shifts/${shiftId}`, { workspace: workspaceId }).then(setR).catch((e) => setErr(errorText(e))), [shiftId, workspaceId]);
  useEffect(() => { load(); }, [load]);
  const act = async (e: FormEvent, fn: () => Promise<void>) => { e.preventDefault(); setErr(''); setBusy(true); try { await fn(); } catch (x) { setErr(errorText(x)); } setBusy(false); };
  const done = r?.status === 'closed';
  return (
    <Popup title={done ? t('Shift closed') : t('This shift')} onClose={done ? onClosed : onClose}>
      {!done && <Tabs value={part} onChange={setPart} items={[['now', t('So far')], ['cash', t('Cash in or out')], ['end', t('Close the shift')]]} />}
      <Message kind="error">{err}</Message>
      {(part === 'now' || done) && (r ? <><ShiftNumbers r={r} />{r.note && <p className="text-sm">{r.note}</p>}<div className="mt-4 flex gap-2"><Button variant="outline" onClick={() => print(<ShiftSheet r={r} />, r.counter.paper)}>{t('Print')}</Button>{done && <Button onClick={onClosed}>{t('Done')}</Button>}</div></> : !err && <p className="muted">{t('Loading…')}</p>)}
      {part === 'cash' && !done && (
        <form className="flex flex-col gap-3" onSubmit={(e) => act(e, async () => { await send(`${POS}/shifts/${shiftId}/cash`, { kind: f.kind, amountPaise: toPaise(f.amount) ?? 0, reason: f.reason }, 'POST', workspaceId); setF({ ...f, amount: '', reason: '' }); setPart('now'); await load(); })}>
          <Tabs value={f.kind} onChange={(kind) => setF({ ...f, kind })} items={[['out', t('Taken out')], ['in', t('Put in')]]} />
          <Field label={t('Amount (₹)')}><Input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          <Field label={t('What for')}><Input required minLength={2} maxLength={200} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Button type="submit" disabled={busy}>{t('Save')}</Button>
        </form>
      )}
      {part === 'end' && !done && (unsent > 0 ? <Message kind="error">{t('{n} bills are not sent yet. Close the shift when the internet is back and they have arrived.', { n: unsent })}</Message> : (
        <form className="flex flex-col gap-3" onSubmit={(e) => act(e, async () => { setR(await send<ShiftReport>(`${POS}/shifts/${shiftId}/close`, { countedPaise: toPaise(f.counted) ?? 0, note: f.note.trim() || null }, 'POST', workspaceId)); })}>
          <Field label={t('Cash in the drawer, counted (₹)')} hint={t('Count first. The difference is shown afterwards.')}><Input required autoFocus inputMode="decimal" className="h-11 text-lg" value={f.counted} onChange={(e) => setF({ ...f, counted: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          <Field label={t('Note')}><Input maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <Button type="submit" disabled={busy}>{t('Close the shift')}</Button>
        </form>
      ))}
    </Popup>
  );
}
