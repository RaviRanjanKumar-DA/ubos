'use client';

import { useState, type FormEvent } from 'react';
import { POS_MODES } from '@ubos/shared';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { POS, rs, send, when, type Receipt, type SaleList } from '@/lib/pos';
import { t } from '@/lib/i18n';

interface Pick { qty: number; toStock: boolean; serials: string }

/** Goods come back: find the bill, choose the pieces, pay the money back. */
export function BackWindow({ shiftId, workspaceId, device, onClose, onDone }: { shiftId: string; workspaceId: string; device: string; onClose: () => void; onDone: (text: string, saleId: string) => void }) {
  const [q, setQ] = useState(''), [rows, setRows] = useState<SaleList['rows'] | null>(null), [r, setR] = useState<Receipt | null>(null), [pick, setPick] = useState<Record<string, Pick>>({}), [mode, setMode] = useState('cash'), [note, setNote] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<void>) => { setErr(''); setBusy(true); try { await fn(); } catch (e) { setErr(errorText(e)); } setBusy(false); };
  const open = (id: string) => act(async () => { setR(await api<Receipt>(`${POS}/sales/${id}`, { workspace: workspaceId })); setPick({}); });
  const find = (e: FormEvent) => { e.preventDefault(); act(async () => { const l = (await api<SaleList>(`${POS}/sales?q=${encodeURIComponent(q.trim())}`, { workspace: workspaceId })).rows; setRows(l); if (l.length === 1) setR(await api<Receipt>(`${POS}/sales/${l[0].id}`, { workspace: workspaceId })); }); };
  const items = Object.entries(pick).filter(([, p]) => p.qty > 0), set = (id: string, change: Partial<Pick>) => setPick({ ...pick, [id]: { ...(pick[id] ?? { qty: 0, toStock: true, serials: '' }), ...change } });
  const save = (e: FormEvent) => {
    e.preventDefault();
    act(async () => {
      const done = await send<{ number: string; refundPaise: number; totalPaise: number }>(`${POS}/sales/${r!.id}/return`, { shiftId, device, refundMode: mode, note: note.trim() || null, items: items.map(([itemId, p]) => ({ itemId, qty: p.qty, toStock: p.toStock, serials: p.serials.split(',').map((s) => s.trim()).filter(Boolean) })) }, 'POST', workspaceId);
      onDone(done.refundPaise ? t('Credit note {number}. Pay back {amount}.', { number: done.number, amount: rs(done.refundPaise) }) : t('Credit note {number}. Nothing to pay back: it was taken off what is still owed.', { number: done.number }), r!.id!);
    });
  };
  return (
    <Popup title={r ? t('Goods back from {number}', { number: r.number }) : t('Take goods back')} onClose={onClose} wide>
      <Message kind="error">{err}</Message>
      {!r ? (
        <>
          <form className="flex gap-2" onSubmit={find}><Input autoFocus required minLength={2} className="h-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Bill number, name or mobile number')} aria-label={t('Bill number, name or mobile number')} /><Button type="submit" className="h-11" disabled={busy}>{t('Find')}</Button></form>
          {rows && <ul className="m-0 mt-3 list-none p-0">{rows.slice(0, 20).map((s) => <li key={s.id}><button type="button" className="flex w-full cursor-pointer justify-between gap-3 border-0 border-b border-solid border-border bg-transparent px-1 py-2 text-left text-sm text-foreground [font-family:inherit]" onClick={() => open(s.id)}><span className="min-w-0"><b>{s.number}</b> · {s.customer}<br /><span className="muted">{when(s.soldAt)}</span></span><b>{rs(s.totalPaise)}</b></button></li>)}{!rows.length && <li className="muted text-sm">{t('No bill found.')}</li>}</ul>}
        </>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={save}>
          <ul className="m-0 list-none p-0">
            {r.lines.map((l) => { const left = l.qty - l.returnedQty, p = pick[l.id]; return (
              <li key={l.id} className="border-b border-border py-2">
                <div className="flex items-center justify-between gap-3"><span className="min-w-0"><b className="break-words">{l.name}</b><br /><span className="muted text-sm">{left ? t('{n} can come back', { n: left }) : t('All came back already')}</span></span>
                  {left > 0 && <span className="flex items-center gap-1"><Button size="sm" variant="outline" aria-label={t('One less of {name}', { name: l.name })} onClick={() => set(l.id, { qty: Math.max(0, (p?.qty ?? 0) - 1) })}>−</Button><b className="w-8 text-center">{p?.qty ?? 0}</b><Button size="sm" variant="outline" aria-label={t('One more of {name}', { name: l.name })} onClick={() => set(l.id, { qty: Math.min(left, (p?.qty ?? 0) + 1) })}>+</Button></span>}</div>
                {!!p?.qty && <div className="mt-2 flex flex-wrap items-center gap-3 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={p.toStock} onChange={(e) => set(l.id, { toStock: e.target.checked })} />{t('Can be sold again')}</label>{l.serial && <Input className="max-w-64" value={p.serials} placeholder={t('Serial numbers, with a comma between')} aria-label={t('Serial numbers, with a comma between')} onChange={(e) => set(l.id, { serials: e.target.value })} />}</div>}
              </li>
            ); })}
          </ul>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2"><Field label={t('Money goes back by')}><Select value={mode} onChange={(e) => setMode(e.target.value)} options={Object.entries(POS_MODES).map(([k, l]) => [k, t(l)])} /></Field><Field label={t('Note')}><Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
          <div className="flex gap-2"><Button type="submit" disabled={busy || !items.length}>{t('Make the credit note')}</Button><Button variant="ghost" onClick={() => { setR(null); setRows(null); }}>{t('Another bill')}</Button></div>
        </form>
      )}
    </Popup>
  );
}
