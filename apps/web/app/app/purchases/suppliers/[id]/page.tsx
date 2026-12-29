'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { GST_STATES, MSME_KINDS } from '@ubos/shared';
import type { MsmeKind } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { askText } from '@/components/Dialogs';
import { PayForm } from '@/components/purchases/PayForm';
import { SupplierForm } from '@/components/purchases/SupplierForm';
import { orderBadge } from '@/components/purchases/Tabs';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Stat, StatRow } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';
import { BUY, buy, dayText, modeName, today, type SupplierView } from '@/lib/purchases';
import { useApi } from '@/lib/query';

/** What was owed before UBOS. */
function OldBalance({ id, onDone, onClose }: { id: string; onDone: () => void; onClose: () => void }) {
  const [f, setF] = useState({ amount: '', asOf: today() });
  const [err, setErr] = useState('');
  return (
    <Card title={t('Old balance')}>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); buy(`/suppliers/${id}/opening`, 'POST', { amountPaise: toPaise(f.amount), asOf: f.asOf }).then(onDone).catch((x) => setErr(errorText(x))); }}>
        <Message kind="error">{err}</Message>
        <Field label={t('Owed to them from before UBOS ₹')}><Input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={t('As of')}><Input required type="date" max={today()} value={f.asOf} onChange={(e) => setF({ ...f, asOf: e.target.value })} /></Field>
        <Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={onClose}>{t('Go back')}</Button>
      </form>
    </Card>
  );
}

export default function SupplierPage() {
  const { id } = useParams<{ id: string }>();
  const { me, version } = useShell();
  const { data: s, error, refetch } = useApi<SupplierView>(`${BUY}/suppliers/${id}`, { deps: [version] });
  const [open, setOpen] = useState<'pay' | 'edit' | 'old' | ''>('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [account, setAccount] = useState('');
  if (!s) return error ? <Message kind="error">{error.message}</Message> : <div className="muted">{t('Loading…')}</div>;
  const done = (text: string) => { setOpen(''); setAccount(''); setMsg({ kind: 'notice', text }); refetch(); };
  const run = (p: Promise<unknown>, text: string) => p.then(() => done(text)).catch((e) => setMsg({ kind: 'error', text: errorText(e) }));
  const remove = async (pid: string) => { const reason = await askText(t('Why is this payment being removed?')); if (reason) run(buy(`/payments/${pid}/void`, 'POST', { reason }), t('Payment removed.')); };
  const ws = !!me.currentWorkspaceId;
  return (
    <>
      <PageHeader title={<>{s.name} {s.isArchived && <Badge tone="grey">{t('Archived')}</Badge>}</>} note={<><Link href="/app/purchases?tab=suppliers">{t('Suppliers')}</Link>{[s.contactName, s.mobile, s.email].filter(Boolean).map((x) => ` · ${x}`)}</>} actions={<>
        {s.canManage && <Button variant="ghost" onClick={() => run(buy(`/suppliers/${id}`, 'PATCH', { isArchived: !s.isArchived }), s.isArchived ? t('Supplier back in use.') : t('Supplier archived.'))}>{s.isArchived ? t('Use again') : t('Archive')}</Button>}
        {s.canManage && <Button variant="outline" onClick={() => setOpen('edit')}>{t('Change')}</Button>}
        {s.canManage && ws && !s.isArchived && <><Link className="btn outline" href={`/app/purchases/orders/new?supplier=${id}`}>{t('New order')}</Link><Link className="btn outline" href={`/app/purchases/new?supplier=${id}`}>{t('Enter a bill')}</Link></>}
        {s.canPay && ws && <Button onClick={() => setOpen('pay')}>{t('Pay')}</Button>}
      </>} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {open && <div className="mb-4">{open === 'edit' ? <SupplierForm supplier={s} canPay={s.canPay} onClose={() => setOpen('')} onDone={() => done(t('Saved.'))} /> : open === 'pay' ? <PayForm supplier={s} duePaise={s.duePaise} advancePaise={s.advancePaise} onClose={() => setOpen('')} onDone={() => done(t('Payment saved.'))} /> : <OldBalance id={id} onClose={() => setOpen('')} onDone={() => done(t('Saved.'))} />}</div>}
      <StatRow>
        <Stat label={t('To pay')} value={inr(s.duePaise, 2)} />
        <Stat label={t('Our advance with them')} value={inr(s.advancePaise, 2)} />
        <Stat label={t('Days to pay')} value={s.payDays ?? '—'} />
        <Stat label={t('Micro or small enterprise')} value={<span className="text-base">{t(MSME_KINDS[s.msme as MsmeKind])}</span>} />
      </StatRow>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('Bills')} actions={s.canManage && ws && !s.bills.some((b) => b.kind === 'opening' && b.status === 'open') ? <Button size="sm" variant="ghost" onClick={() => setOpen('old')}>{t('Add old balance')}</Button> : undefined}>
            <DataTable rows={s.bills} rowKey={(b) => b.id} empty={t('No bills yet.')} columns={[
              { key: 'n', label: t('Bill'), render: (b) => <Link href={`/app/purchases/bills/${b.id}`}>{b.kind === 'opening' ? t('Old balance') : b.number}</Link> },
              { key: 'd', label: t('Date'), render: (b) => dayText(b.billedOn) }, { key: 'u', label: t('Due on'), render: (b) => dayText(b.dueOn) },
              { key: 't', label: t('Total'), align: 'right', render: (b) => inr(b.totalPaise - b.returnedPaise, 2) },
              { key: 'l', label: t('To pay'), align: 'right', render: (b) => (b.status === 'cancelled' ? t('Cancelled') : b.duePaise ? <b>{inr(b.duePaise, 2)}</b> : t('Paid')) },
            ]} />
          </Card>
          <Card title={t('Money paid')}>
            <DataTable rows={s.payments} rowKey={(p) => p.id} empty={t('No payments yet.')} columns={[
              { key: 'd', label: t('Date'), render: (p) => dayText(p.paidOn) },
              { key: 'w', label: t('What'), render: (p) => <span className={p.isVoided ? 'text-muted-foreground line-through' : ''}>{p.kind === 'refund' ? `${t('They paid us back')} · ` : ''}{t(modeName(p.mode))}{p.reference && ` · ${p.reference}`}{p.tdsPaise > 0 && ` · TDS ${inr(p.tdsPaise, 2)}`}{p.isVoided && ` · ${p.voidReason}`}</span> },
              { key: 'a', label: t('Amount'), align: 'right', render: (p) => inr(p.amountPaise, 2) },
              ...(s.canPay ? [{ key: 'x', label: '', align: 'right' as const, render: (p: SupplierView['payments'][number]) => (p.isVoided ? null : <Button size="sm" variant="ghost" onClick={() => remove(p.id)}>{t('Remove')}</Button>) }] : []),
            ]} />
          </Card>
          {s.orders.length > 0 && <Card title={t('Orders')}><DataTable rows={s.orders} rowKey={(o) => o.id} columns={[{ key: 'n', label: t('Order'), render: (o) => <Link href={`/app/purchases/orders/${o.id}`}>{o.number}</Link> }, { key: 'd', label: t('Date'), render: (o) => dayText(o.orderedOn) }, { key: 's', label: t('Status'), render: (o) => orderBadge(o.status) }, { key: 't', label: t('Total'), align: 'right', render: (o) => inr(o.totalPaise, 2) }]} /></Card>}
        </div>
        <Card title={t('Details')}>
          <div className="flex flex-col gap-2 text-sm">
            {s.gstin && <div>GSTIN: {s.gstin}</div>}
            {s.stateCode && <div>{t('State')}: {GST_STATES[s.stateCode]}</div>}
            {s.address && <div>{s.address}</div>}
            {s.udyam && <div>{s.udyam}</div>}
            {s.upiId && <div>UPI: {s.upiId}</div>}
            {s.hasAccount && <div className="flex flex-wrap items-center gap-2">{t('Account')}: {account || `•••• ${s.accountLast4}`}{s.ifsc && ` · ${s.ifsc}`}{!account && <Button size="sm" variant="ghost" onClick={() => buy<{ account: string }>(`/suppliers/${id}/account`).then((r) => setAccount(r.account)).catch((e) => setMsg({ kind: 'error', text: errorText(e) }))}>{t('Show')}</Button>}</div>}
            {s.note && <div className="text-muted-foreground">{s.note}</div>}
          </div>
        </Card>
      </div>
    </>
  );
}
