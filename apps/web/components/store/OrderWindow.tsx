'use client';

import Link from 'next/link';
import { useState } from 'react';
import { RETURN_REASONS, STORE_RETURNS, STORE_STATES } from '@ubos/shared';
import { askConfirm, askText } from '@/components/Dialogs';
import { Popup } from '@/components/files/Popup';
import { ShopSum } from '@/components/shop/ShopSum';
import { Badge, Button, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { priceInr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { STORE, type StoreHome, type StoreOne } from '@/lib/store';
import { ArrivedForm } from './ArrivedForm';
import { RefundForm } from './RefundForm';
import { ReturnNote } from './ReturnNote';

type Step = { kind: 'refund' | 'return' } | { kind: 'arrived'; id: string } | null;
/** One store order with everything that can be done with it. Sending happens on its sales order, as for every other order. */
export function OrderWindow({ id, home, onClose, onChanged }: { id: string; home: StoreHome; onClose: () => void; onChanged: () => void }) {
  const { data: o, error, refetch } = useApi<StoreOne>(`${STORE}/orders/${id}`), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [step, setStep] = useState<Step>(null), [copied, setCopied] = useState(false);
  const act = async (path: string, body: unknown, done: string) => {
    setBusy(true); setErr(''); setMsg('');
    try { await api(`${STORE}/${path}`, { method: 'POST', body: body ?? {} }); setMsg(done); setStep(null); } catch (x) { setErr(errorText(x)); }
    setBusy(false); refetch(); onChanged();
  };
  const cancel = async () => { const reason = await askText(t('Why is this order cancelled? The customer is told.')); if (reason?.trim()) void act(`orders/${id}/cancel`, { reason: reason.trim() }, t('Cancelled. The stock is free again.')); };
  const answer = async (r: string, agree: boolean) => {
    if (agree) return (await askConfirm(t('Take these goods back? The customer is told to send them.'), t('Yes'))) && act(`returns/${r}/answer`, { agree }, t('The customer has been told.'));
    const reply = await askText(t('Tell the customer why')); if (reply?.trim()) await act(`returns/${r}/answer`, { agree, reply: reply.trim() }, t('The customer has been told.'));
  };
  if (!o) return <Popup title={t('Order')} onClose={onClose}><Message kind="error">{error?.message}</Message></Popup>;
  const placed = o.state !== 'unpaid' && o.state !== 'left' && o.state !== 'cancelled', openReturn = o.returns.some((r) => r.status === 'asked' || r.status === 'agreed'), box = 'rounded-lg border border-solid border-border p-3';
  return (
    <Popup title={`${o.number ?? t('Order')} · ${o.name}`} onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm"><Badge tone={STORE_STATES[o.state].tone}>{t(STORE_STATES[o.state].label)}</Badge><Badge>{o.pay === 'cod' ? t('Cash on delivery') : t('Online')}</Badge>{istWhen(o.createdAt)}<Link href={`/app/leads/${o.leadId}`}>{t('Customer history')}</Link>{o.invoice && <Link href={`/app/invoices/${o.invoice.id}`}>{t('Bill {number}', { number: o.invoice.number })}</Link>}</p>
        <Message kind="notice">{msg}</Message><Message kind="error">{err}</Message>
        {o.problem && <div className={`${box} border-red-300`}><b>{t('This order needs a look')}</b><p className="mb-2 mt-1">{o.problem}</p>{o.canManage && <Button size="sm" disabled={busy} onClick={() => act(`orders/${id}/again`, null, t('Done. The order goes on.'))}>{t('Try again')}</Button>}</div>}
        {o.owedPaise > 0 && <div className={`${box} border-red-300`}><b>{t('Pay back {amount}', { amount: priceInr(o.owedPaise) })}</b>{step?.kind === 'refund' ? <RefundForm o={o} online={home.online} busy={busy} onSend={(b) => act(`orders/${id}/refund`, b, t('Paid back. The customer has been told.'))} onClose={() => setStep(null)} /> : o.canManage && <p className="mb-0 mt-2"><Button size="sm" onClick={() => setStep({ kind: 'refund' })}>{t('Pay back')}</Button></p>}</div>}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
          <div className="text-sm">
            <b>{o.way === 'pickup' ? t('Collects it') : t('Send to')}</b>
            <p className="mb-0 mt-1">{o.name}{o.address && <><br />{o.address}<br />{[o.city, o.pincode].filter(Boolean).join(' ')}<br />{o.stateName}</>}</p>
            <p className="mb-0 mt-2">{o.mobile && <a href={`tel:${o.mobile}`}>{o.mobile}</a>}{o.email && <><br />{o.email}</>}{o.gstin && <><br />GSTIN {o.gstin}</>}</p>
            {o.note && <p className="mb-0 mt-2 whitespace-pre-line">“{o.note}”</p>}
            {o.paymentRef && <p className="mb-0 mt-2 text-xs text-muted-foreground">{t('Payment')}: {o.paymentRef}{o.refundRef && <><br />{t('Paid back')}: {o.refundRef}</>}</p>}
            {o.cancelReason && <p className="mb-0 mt-2">{t('Cancelled')}: {o.cancelReason}</p>}
          </div>
          <div className="text-sm"><ul className="m-0 mb-3 grid list-none gap-1.5 p-0">{o.lines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.qty} × {l.name}{l.back > 0 && <span className="text-muted-foreground"> ({t('{n} came back', { n: l.back })})</span>}</span><span>{priceInr(l.qty * l.unitPaise)}</span></li>)}</ul><ShopSum t={t} o={o} /></div>
        </div>
        {o.returns.map((r) => (
          <div key={r.id} className={box}>
            <p className="m-0 flex flex-wrap items-center gap-2"><b>{t('Return')}</b><Badge tone={STORE_RETURNS[r.status].tone}>{t(STORE_RETURNS[r.status].label)}</Badge><span className="text-sm text-muted-foreground">{istWhen(r.createdAt)}</span></p>
            <p className="mb-0 mt-1 text-sm">{r.items.map((x) => `${x.qty} × ${o.lines[x.line]?.name ?? ''}`).join(', ')}<br />{t(RETURN_REASONS[r.reason])}{r.note && `: ${r.note}`}{r.reply && <><br />{t('Our answer')}: {r.reply}</>}{r.creditPaise > 0 && <><br />{t('Credit note')}: {priceInr(r.creditPaise)}</>}</p>
            {o.canManage && r.status === 'asked' && <p className="mb-0 mt-2 flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => answer(r.id, true)}>{t('Take it back')}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => answer(r.id, false)}>{t('Refuse')}</Button></p>}
            {o.canManage && r.status === 'agreed' && (step?.kind === 'arrived' && step.id === r.id ? <ArrivedForm o={o} r={r} busy={busy} onSend={(b) => act(`returns/${r.id}/arrived`, b, t('Noted. A credit note was made for the goods.'))} onClose={() => setStep(null)} /> : <p className="mb-0 mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={() => setStep({ kind: 'arrived', id: r.id })}>{t('The goods are here')}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => answer(r.id, false)}>{t('Refuse')}</Button></p>)}
          </div>
        ))}
        {step?.kind === 'return' && <div className={box}><ReturnNote o={o} busy={busy} onSend={(b) => act(`orders/${id}/returns`, b, t('The return is noted.'))} onClose={() => setStep(null)} /></div>}
        <div className="flex flex-wrap gap-2">
          {o.order && <Link className="btn" href={`/app/orders/${o.order.id}`}>{(o.state === 'new' || o.state === 'part') && home.canDispatch ? t('Send the goods') : t('Open the sales order')}</Link>}
          {o.canManage && placed && !o.invoice && !o.problem && <Button variant="outline" disabled={busy} onClick={() => act(`orders/${id}/bill`, null, t('The bill is made.'))}>{t('Make the bill now')}</Button>}
          {o.canManage && !openReturn && step?.kind !== 'return' && o.lines.some((l) => l.canComeBack > 0) && <Button variant="outline" onClick={() => setStep({ kind: 'return' })}>{t('Note a return')}</Button>}
          <Button variant="outline" onClick={() => { void navigator.clipboard.writeText(o.link); setCopied(true); }}>{copied ? t('Copied') : t('Copy the customer’s link')}</Button>
          {o.canManage && o.canCancel && <Button variant="danger" disabled={busy} onClick={cancel}>{t('Cancel the order')}</Button>}
        </div>
      </div>
    </Popup>
  );
}
