'use client';

import { useCallback, useEffect, useState } from 'react';
import { SERVICE_STATUS, SERVICE_TONE, SETUP_PARTNER_KINDS, serviceOpen } from '@ubos/shared';
import { Badge, Button, Card, Empty, Message } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import type { Paper } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { payService, saveBlob, services, type Offer, type Offers, type ServiceOrder, type ServiceOrderDetail } from '@/lib/services';
import { OfferFacts, OrderForm, PaperPicker } from './OrderForm';
import { ServiceThread } from './ServiceThread';

interface Props { data: Offers; orders: ServiceOrder[]; papers: Paper[]; stepKeys: string[]; canManage: boolean; contact: { name: string; mobile: string }; reload: () => void }

/** Work given to partners: every order with its papers and messages, and services that are not on the Registrations list. */
export function OrdersTab({ data, orders, papers, stepKeys, canManage, contact, reload }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [buying, setBuying] = useState<Offer | null>(null);
  const [note, setNote] = useState('');
  const more = data.offers.filter((o) => !stepKeys.includes(o.stepKey));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message>{note}</Message>
      <Card title={t('Your orders')}>
        {!orders.length && <Empty>{t('Nothing ordered yet. Press “Get it done” on a registration to order it.')}</Empty>}
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {orders.map((o) => (
            <li key={o.id} className="flex flex-col gap-3 border-0 border-b border-solid border-border pb-4 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><b>{o.title}</b><p className="m-0 text-xs text-muted-foreground">{o.number}{o.reference && ` · ${t('Reference')}: ${o.reference}`}</p></div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={SERVICE_TONE[o.status]}>{t(SERVICE_STATUS[o.status])}</Badge>
                  <Button size="sm" variant="outline" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? t('Close') : t('Open')}</Button>
                </div>
              </div>
              {open === o.id && <OrderDetail id={o.id} onlinePay={data.onlinePay} papers={papers} canManage={canManage} reload={reload} />}
            </li>
          ))}
        </ul>
      </Card>
      {!!more.length && (
        <Card title={t('More services')}>
          <ul className="m-0 flex list-none flex-col gap-4 p-0">
            {more.map((o) => buying?.id === o.id
              ? <li key={o.id}><OrderForm offer={o} onlinePay={data.onlinePay} papers={papers} contact={contact} onClose={() => setBuying(null)} onDone={(n) => { setBuying(null); setNote(t('Order {number} placed.', { number: n })); reload(); }} /></li>
              : <li key={o.id} className="flex flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 flex-1 basis-72 flex-col gap-1"><b>{o.title}</b><OfferFacts o={o} /></div>{canManage && <Button size="sm" onClick={() => setBuying(o)}>{t('Get it done')}</Button>}</li>)}
          </ul>
        </Card>
      )}
    </div>
  );
}

function OrderDetail({ id, onlinePay, papers, canManage, reload }: { id: string; onlinePay: boolean; papers: Paper[]; canManage: boolean; reload: () => void }) {
  const [d, setD] = useState<ServiceOrderDetail | null>(null);
  const [pick, setPick] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => services<ServiceOrderDetail>(`/${id}`).then(setD).catch((e) => setErr(errorText(e))), [id]);
  useEffect(() => { load(); }, [load]);
  const run = async (job: () => Promise<unknown>) => { setErr(''); try { await job(); await load(); reload(); return true; } catch (e) { setErr(errorText(e)); return false; } };
  if (!d) return err ? <Message kind="error">{err}</Message> : <Empty>{t('Loading…')}</Empty>;
  const live = serviceOpen(d.status) || d.status === 'awaiting_payment';
  const c = d.partnerContact;
  const paid = d.status !== 'awaiting_payment' && d.orderId;
  return (
    <div className="flex flex-col gap-4 rounded-md border border-solid border-border p-4">
      <Message kind="error">{err}</Message>
      {d.closedNote && <p className="m-0 text-sm">{t('Reason')}: {d.closedNote}</p>}
      {(d.status === 'declined' || d.status === 'cancelled') && paid && <Message>{d.refunded ? t('Your UBOS service charge was returned.') : t('If you paid the UBOS service charge, UBOS returns it to you.')}</Message>}
      {d.status === 'awaiting_payment' && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>{t('UBOS service charge')}: <b>{inr(d.payUbosPaise)}</b></span>
          {canManage && (onlinePay ? <Button size="sm" onClick={() => run(() => payService(id))}>{t('Pay now')}</Button> : <span className="text-muted-foreground">{t('Pay by bank transfer or UPI. The work goes to the partner once UBOS confirms the payment.')}</span>)}
        </div>
      )}
      <div className="flex flex-col gap-1 text-sm">
        <span>{t('Partner')}: <b>{d.partner}</b> ({t(SETUP_PARTNER_KINDS[d.partnerKind])}{c?.membershipNo && `, ${t('Membership no.')} ${c.membershipNo}`})</span>
        {c && <span className="break-words">{[c.person, c.mobile, c.email, c.city].filter(Boolean).join(' · ')}</span>}
        <span>{t('Partner’s fee')}: <b>{inr(d.feePaise)}</b> {d.feePaid ? <Badge tone="ok">{t('Paid')}</Badge> : t('(pay the partner directly)')}</span>
        {c?.payTo && !d.feePaid && <span className="whitespace-pre-line break-words">{t('Pay to')}: {c.payTo}</span>}
      </div>
      <ServiceThread me="customer" messages={d.messages} papers={d.papers}
        onOpen={(p) => run(async () => saveBlob(await services<Blob>(`/${id}/papers/${p.id}/file`), p.fileName))}
        onSay={canManage && live ? (body) => run(() => services(`/${id}/messages`, 'POST', { body })) : undefined}
        paperActions={(p) => canManage && (p.by === 'partner'
          ? (p.saved ? <span className="text-xs text-muted-foreground">{t('Saved in your papers')}</span> : <Button size="sm" onClick={() => run(() => services(`/${id}/papers/${p.id}/save`, 'POST'))}>{t('Save in my papers')}</Button>)
          : <Button size="sm" variant="ghost" onClick={() => run(() => services(`/${id}/papers/${p.id}`, 'DELETE'))}>{t('Stop sharing')}</Button>)} />
      {pick && (
        <div className="flex flex-col gap-3">
          <PaperPicker papers={papers} chosen={pick} toggle={(x) => setPick(pick.includes(x) ? pick.filter((y) => y !== x) : [...pick, x])} />
          <div className="flex gap-2"><Button size="sm" disabled={!pick.length} onClick={async () => { if (await run(() => services(`/${id}/papers`, 'POST', { documentIds: pick }))) setPick(null); }}>{t('Share')}</Button><Button size="sm" variant="ghost" onClick={() => setPick(null)}>{t('Cancel')}</Button></div>
        </div>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          {live && !pick && <Button size="sm" variant="outline" onClick={() => setPick([])}>{t('Share papers')}</Button>}
          {c && !d.feePaid && d.feePaise > 0 && <Button size="sm" variant="outline" onClick={async () => { if (await askConfirm(t('Did you pay {amount} to the partner?', { amount: inr(d.feePaise) }), t('Yes, paid'))) await run(() => services(`/${id}/fee-paid`, 'POST')); }}>{t('I paid the partner')}</Button>}
          {d.mayCancel && <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(t('Cancel this order?'), t('Cancel order'))) await run(() => services(`/${id}/cancel`, 'POST', {})); }}>{t('Cancel order')}</Button>}
        </div>
      )}
    </div>
  );
}
