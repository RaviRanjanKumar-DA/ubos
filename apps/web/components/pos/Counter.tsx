'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm, askText } from '@/components/Dialogs';
import { Popup } from '@/components/files/Popup';
import { Button, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { EMPTY_CART, POS, rs, when, type Cart, type Item, type Receipt } from '@/lib/pos';
import { dropHeld, keepPage, loadHeld, putHeld, type Held } from '@/lib/pos-store';
import { BackWindow } from './BackWindow';
import { CartBox } from './CartBox';
import { Find } from './Find';
import { OtherItem } from './OtherItem';
import { PayWindow } from './PayWindow';
import { usePrint } from './print';
import { ReceiptSheet, ReceiptView } from './ReceiptSheet';
import { ShiftWindow } from './ShiftWindow';
import type { Till } from './useTill';

type Win = 'pay' | 'other' | 'held' | 'shift' | 'back' | 'unsent' | null;
const AUTO = 'ubos.counterPrint';

/** The counter while a shift is open. */
export function Counter({ till }: { till: Till }) {
  const data = till.data!, ws = till.till!.workspaceId, shift = data.shift!;
  const [cart, setCart] = useState<Cart>(EMPTY_CART), [win, setWin] = useState<Win>(null), [done, setDone] = useState<Receipt | null>(null), [held, setHeld] = useState<Held[]>([]), [auto, setAuto] = useState(true), [note, setNote] = useState('');
  const { print, area } = usePrint();
  useEffect(() => { keepPage(); setAuto(localStorage.getItem(AUTO) !== 'off'); loadHeld(data.counter.id).then(setHeld).catch(() => {}); }, [data.counter.id]);
  useEffect(() => { // A half-made bill is not lost by a wrong press on the back button.
    if (!cart.lines.length) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [cart.lines.length]);

  const add = useCallback(async (p: Item, scanned?: string) => {
    let serials: string[] = [];
    if (p.lotKind === 'serial') {
      const text = scanned ?? await askText(t('Serial number of {name} (several with a comma between)', { name: p.name }));
      serials = [...new Set((text ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))];
      if (!serials.length) return;
    }
    setCart((c) => {
      const old = c.lines.find((l) => l.packageId === p.id), all = old ? [...new Set([...old.serials, ...serials])] : serials;
      if (old) return { ...c, lines: c.lines.map((l) => (l === old ? { ...l, serials: all, qty: p.lotKind === 'serial' ? all.length : l.qty + 1 } : l)) };
      return { ...c, lines: [...c.lines, { key: crypto.randomUUID(), packageId: p.id, name: p.name, qty: serials.length || 1, offPaise: 0, serials, unitPaise: 0, gstBp: p.gstBp }] };
    });
  }, []);
  const hold = async () => {
    const text = await askText(t('Name or note for this bill'));
    if (text === null) return;
    await putHeld({ id: crypto.randomUUID(), counterId: data.counter.id, at: new Date().toISOString(), note: text.trim(), cart });
    setCart(EMPTY_CART); setHeld(await loadHeld(data.counter.id));
  };
  const take = async (h: Held) => { if (cart.lines.length && !(await askConfirm(t('The bill on the screen will be emptied.'), t('Go on')))) return; setCart(h.cart); await dropHeld(h.id); setHeld(await loadHeld(data.counter.id)); setWin(null); };
  const finished = (r: Receipt) => { setWin(null); setCart(EMPTY_CART); setDone(r); if (auto) print(<ReceiptSheet r={r} />, r.counter.paper); };
  const again = async (id: string) => { const r = await api<Receipt>(`${POS}/sales/${id}`, { workspace: ws }); print(<ReceiptSheet r={r} copy />, r.counter.paper); };
  const stuck = till.unsent.filter((u) => u.error).length;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-2">
        <b className="text-lg">{data.counter.name}</b>
        <span className="muted text-sm">{data.cashier}</span>
        <span role="status" className={`rounded-full px-3 py-1 text-sm ${till.online ? 'bg-ok-bg text-ok' : 'bg-warn-bg text-warn'}`}>{till.online ? t('Online') : t('No internet. You can go on selling.')}</span>
        {!!till.unsent.length && <Button size="sm" variant="outline" onClick={() => setWin('unsent')}>{t('Bills not sent yet: {n}', { n: till.unsent.length })}{stuck ? ` · ${t('{n} refused', { n: stuck })}` : ''}</Button>}
        <span className="ml-auto flex flex-wrap gap-2">
          {data.canReturn && <Button size="sm" variant="outline" disabled={!till.online} onClick={() => setWin('back')}>{t('Take goods back')}</Button>}
          <Button size="sm" variant="outline" disabled={!till.online} onClick={() => setWin('shift')}>{t('Shift')}</Button>
          <Button size="sm" variant="ghost" onClick={() => { window.location.href = '/app/pos'; }}>{t('Leave the counter')}</Button>
        </span>
      </header>
      {(till.signIn || till.error || note) && <div className="px-4 pt-3">{till.signIn && <Message kind="error">{t('You are signed out. Bills are kept on this device until you sign in again.')} <Link href="/login">{t('Sign in')}</Link></Message>}<Message kind="error">{till.error}</Message><Message>{note}</Message></div>}
      <main className="grid flex-1 grid-cols-[minmax(0,1fr)] gap-4 p-4 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_400px] lg:grid-rows-[minmax(0,1fr)]">
        <Find data={data} workspaceId={ws} online={till.online} onAdd={add} onOther={() => setWin('other')} />
        <CartBox data={data} cart={cart} onChange={setCart} onPay={() => { setNote(''); setWin('pay'); }} onHold={hold} held={held.length} onHeld={() => setWin('held')} />
      </main>
      {win === 'pay' && <PayWindow till={till} workspaceId={ws} cart={cart} onClose={() => setWin(null)} onDone={finished} />}
      {win === 'other' && <OtherItem registered={!!data.seller?.gstin} onClose={() => setWin(null)} onAdd={(i) => { setCart((c) => ({ ...c, lines: [...c.lines, { key: crypto.randomUUID(), packageId: null, qty: 1, offPaise: 0, serials: [], ...i }] })); setWin(null); }} />}
      {win === 'shift' && <ShiftWindow shiftId={shift.id} workspaceId={ws} unsent={till.unsent.length} print={print} onClose={() => setWin(null)} onClosed={() => { setWin(null); till.refresh(); }} />}
      {win === 'back' && <BackWindow shiftId={shift.id} workspaceId={ws} device={till.device} onClose={() => setWin(null)} onDone={(text, id) => { setWin(null); setNote(text); till.refresh(); again(id).catch(() => {}); }} />}
      {win === 'held' && <Popup title={t('Bills on hold')} onClose={() => setWin(null)}><ul className="m-0 list-none p-0">{held.map((h) => <li key={h.id} className="flex items-center justify-between gap-3 border-b border-border py-2"><span><b>{h.note || t('No note')}</b><br /><span className="muted text-sm">{when(h.at)} · {t('{n} products', { n: h.cart.lines.length })}</span></span><Button size="sm" onClick={() => take(h)}>{t('Take back')}</Button></li>)}</ul></Popup>}
      {win === 'unsent' && (
        <Popup title={t('Not sent yet')} onClose={() => setWin(null)} wide>
          <p className="muted text-sm">{t('These bills are kept on this device and are sent by themselves when the internet is back. Do not clear the data of this browser before that.')}</p>
          <ul className="m-0 list-none p-0">{till.unsent.map((u) => <li key={u.clientId} className="border-b border-border py-2 text-sm"><div className="flex justify-between gap-3"><span><b>{u.receipt.number}</b> · {when(u.body.soldAt)}</span><b>{rs(u.body.totalPaise)}</b></div>{u.error && <div className="mt-1 flex flex-wrap items-center gap-2 text-bad"><span>{u.error}</span><Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(t('Remove {number} from this device? It will not be in the books.', { number: u.receipt.number }), t('Remove'))) till.forget(u); }}>{t('Remove')}</Button></div>}<Button size="sm" variant="ghost" onClick={() => print(<ReceiptSheet r={u.receipt} copy />, u.receipt.counter.paper)}>{t('Print')}</Button></li>)}</ul>
          <div className="mt-3"><Button onClick={till.again}>{t('Send now')}</Button></div>
        </Popup>
      )}
      {done && (
        <Popup title={t('Bill {number}', { number: done.number })} onClose={() => setDone(null)}>
          {done.changePaise > 0 ? <p className="mt-0 text-2xl font-bold">{t('Give back {amount}', { amount: rs(done.changePaise) })}</p> : <p className="mt-0 text-lg font-bold text-ok">{t('Paid')}: {rs(done.totalPaise - done.duePaise)}</p>}
          {!done.id && <p className="text-sm text-warn">{t('Made without internet. It is sent by itself later.')}</p>}
          <div className="mb-3 flex flex-wrap gap-2"><Button autoFocus onClick={() => setDone(null)}>{t('Next customer')}</Button><Button variant="outline" onClick={() => print(<ReceiptSheet r={done} />, done.counter.paper)}>{t('Print')}</Button></div>
          <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); localStorage.setItem(AUTO, e.target.checked ? 'on' : 'off'); }} />{t('Print every bill by itself')}</label>
          <ReceiptView r={done} />
        </Popup>
      )}
      {area}
    </div>
  );
}
