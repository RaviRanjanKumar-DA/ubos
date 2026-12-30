'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { PAY_TONE, type ChatOrder, type ChatPayment, type ChatShopData, type PayStatus } from '@/lib/whatsapp-shop';
import { ProductPicker } from './ProductPicker';

const post = <T,>(path: string, body: unknown = {}) => api<T>(`/api/v1/${path}`, { method: 'POST', body });

/** The shop beside a WhatsApp chat (8.25): the customer's orders, sending products and asking for money. */
export function ChatShop({ id, open, tick, onChange }: { id: string; open: boolean; tick: number; onChange: () => void }) {
  const { me } = useShell();
  const on = me.features.includes('svc.whatsapp_shop');
  const d = useApi<ChatShopData>(on ? `/api/v1/conversations/${id}/shop` : null, { deps: [id, tick] });
  const [show, setShow] = useState<'products' | 'pay' | null>(null);
  const [bill, setBill] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const run = async (job: () => Promise<string>) => { setBusy(true); setMsg(null); try { setMsg({ kind: 'notice', text: await job() }); setShow(null); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); } finally { setBusy(false); d.refetch(); onChange(); } };
  if (!d.data?.whatsapp) return null;
  const s = d.data, chosen = s.bills.find((b) => b.id === bill) ?? s.bills[0];
  const send = (packageIds: string[], text: string) => void run(async () => { await post(`conversations/${id}/products`, { packageIds, text }); return t('Products sent.'); });
  const ask = () => void run(async () => {
    const r = await post<{ how: 'chat' | 'link'; note: string | null }>(`conversations/${id}/pay`, { invoiceId: chosen.id });
    return r.how === 'chat' ? t('Sent. The customer can pay right in the chat.') : [t('A payment link was sent.'), r.note && t(r.note)].filter(Boolean).join(' ');
  });
  const live = s.orders.filter((o) => o.status === 'new'), done = s.orders.find((o) => o.status !== 'new');
  return (
    <div className="mb-2 flex flex-col gap-2">
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {[...live, ...(done ? [done] : [])].map((o) => <OrderCard key={o.id} o={o} can={s.can} busy={busy} run={run} />)}
      {s.payments.slice(0, 2).map((p) => <PaymentRow key={p.id} p={p} busy={busy} onCheck={() => void run(async () => ((await post<{ status: PayStatus }>(`whatsapp-payments/${p.id}/check`)).status === 'paid' ? t('Paid. It is on the bill now.') : t('Not paid yet.')))} />)}
      {open && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setShow(show === 'products' ? null : 'products')}>{t('Send products')}</Button>
          {!!s.bills.length && <Button size="sm" variant="outline" onClick={() => setShow(show === 'pay' ? null : 'pay')}>{t('Ask for payment')}</Button>}
        </div>
      )}
      {open && show === 'products' && <ProductPicker catalogue={s.catalogue} busy={busy} onSend={send} onClose={() => setShow(null)} />}
      {open && show === 'pay' && chosen && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3">
          <Select className="min-w-0 flex-1" aria-label={t('Bill')} value={chosen.id} onChange={(e) => setBill(e.target.value)} options={s.bills.map((b): [string, string] => [b.id, `${b.number} · ${inr(b.duePaise, 2)}`])} />
          <Button size="sm" disabled={busy} onClick={ask}>{s.inChatPay ? t('Ask to pay in the chat') : t('Send a payment link')}</Button>
        </div>
      )}
    </div>
  );
}

const STATE: Record<ChatOrder['status'], string> = { new: 'New order', ordered: 'Sales order made', billed: 'Bill made', closed: 'Closed' };

function OrderCard({ o, can, busy, run }: { o: ChatOrder; can: ChatShopData['can']; busy: boolean; run: (job: () => Promise<string>) => Promise<void> }) {
  const make = (path: string, body: unknown, text: string) => void run(async () => { const r = await post<{ number: string | null }>(`whatsapp-orders/${o.id}/${path}`, body); return `${text}${r.number ? ` ${r.number}` : ''}`; });
  const close = async () => { if (await askConfirm(t('Close this order without a bill?'))) await run(async () => { await post(`whatsapp-orders/${o.id}/close`); return t('Closed.'); }); };
  const fresh = o.status === 'new', other = o.askedPaise > 0 && o.askedPaise !== o.totalPaise;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><Badge tone={fresh ? 'warn' : o.status === 'closed' ? 'grey' : 'ok'}>{t(STATE[o.status])}</Badge><b className="tabular-nums">{inr(o.totalPaise, 2)}</b></div>
      <div>{o.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}</div>
      {o.note && <div className="text-muted-foreground">“{o.note}”</div>}
      {o.unknownLines > 0 && <div className="text-bad">{t('Products of this order that are not in your list any more: {n}', { n: o.unknownLines })}</div>}
      {fresh && other && <div className="text-muted-foreground">{t('The customer saw {amount}. The bill uses your price of today.', { amount: inr(o.askedPaise, 2) })}</div>}
      {o.salesOrderId && <Link href={`/app/orders/${o.salesOrderId}`}>{t('Open the sales order')}</Link>}
      {o.invoiceId && <Link href={`/app/invoices/${o.invoiceId}`}>{o.invoiceNumber ?? t('Open the draft bill')}</Link>}
      {fresh && (
        <div className="mt-1 flex flex-wrap gap-2">
          {can.bill && o.items.length > 0 && <Button size="sm" disabled={busy} onClick={() => make('bill', { issue: can.issue }, can.issue ? t('Bill made:') : t('Draft bill made.'))}>{t('Make the bill')}</Button>}
          {can.order && o.items.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => make('order', {}, t('Sales order made:'))}>{t('Make a sales order')}</Button>}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void close()}>{t('Close')}</Button>
        </div>
      )}
    </div>
  );
}

const PAY: Record<PayStatus, string> = { pending: 'Waiting for payment', paid: 'Paid', failed: 'Not sent', expired: 'Request ended' };

function PaymentRow({ p, busy, onCheck }: { p: ChatPayment; busy: boolean; onCheck: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone={PAY_TONE[p.status]}>{t(PAY[p.status])}</Badge>
      <Link href={`/app/invoices/${p.invoiceId}`}>{p.invoice}</Link><span className="tabular-nums">{inr(p.amountPaise, 2)}</span>
      {p.problem && <span className="text-muted-foreground">{t(p.problem)}</span>}
      {p.status === 'pending' && <Button size="sm" variant="ghost" disabled={busy} onClick={onCheck}>{t('Check now')}</Button>}
    </div>
  );
}
