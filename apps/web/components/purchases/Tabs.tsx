'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AGE_BUCKETS, PURCHASE_ORDER_STATUSES } from '@ubos/shared';
import type { AgeBucket, PurchaseOrderStatus } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select, Stat, StatRow } from '@/components/ui';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { BUY, dayText, ORDER_TONE, today, type BillRow, type OrderRow, type OwedRow, type Payables, type SupplierRow, type Warning } from '@/lib/purchases';
import { useApi } from '@/lib/query';
import { PayForm } from './PayForm';

const AGES: Record<AgeBucket, string> = { notDue: 'Not yet due', d1to30: '1 to 30 days late', d31to60: '31 to 60 days late', d61to90: '61 to 90 days late', d90plus: 'Over 90 days late' };
export const orderBadge = (s: string) => <Badge tone={ORDER_TONE[s]}>{t(PURCHASE_ORDER_STATUSES[s as PurchaseOrderStatus])}</Badge>;
const billName = (b: { kind: string; number: string }) => (b.kind === 'opening' ? t('Old balance') : b.number);
const warnText = (w: Warning) => (w.kind === 'msme' ? (w.late ? t('Small supplier: the last day by law was {day}', { day: dayText(w.day) }) : t('Small supplier: pay by {day} by law', { day: dayText(w.day) })) : w.late ? t('Not paid within 180 days: the GST credit has to be reversed') : t('Pay by {day} to keep the GST credit', { day: dayText(w.day) }));

/** Who is owed how much, and what to pay first. */
export function ToPay({ version }: { version: number }) {
  const { data: d, error, refetch } = useApi<Payables>(`${BUY}/payables`, { deps: [version] });
  const [pay, setPay] = useState<OwedRow | null>(null);
  const [err, setErr] = useState('');
  const columns = [
    { key: 'supplier', label: t('Supplier'), render: (r: OwedRow) => <><Link href={`/app/purchases/suppliers/${r.supplierId}`}>{r.supplier}</Link>{r.warning && <div className={r.warning.late ? 'text-xs text-bad' : 'text-xs text-muted-foreground'}>{warnText(r.warning)}</div>}</> },
    { key: 'bill', label: t('Bill'), render: (r: OwedRow) => <Link href={`/app/purchases/bills/${r.id}`}>{billName(r)}</Link> },
    { key: 'due', label: t('Due on'), render: (r: OwedRow) => <>{dayText(r.dueOn)} {r.late > 0 && <Badge tone="bad">{t('{n} days late', { n: r.late })}</Badge>}</> },
    { key: 'left', label: t('To pay'), align: 'right' as const, render: (r: OwedRow) => <b>{inr(r.duePaise, 2)}</b> },
    ...(d?.canPay ? [{ key: 'pay', label: '', align: 'right' as const, render: (r: OwedRow) => <Button size="sm" variant="outline" onClick={() => setPay(r)}>{t('Pay')}</Button> }] : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <Message kind="error">{err || error?.message}</Message>
      <StatRow>
        <Stat label={t('To pay in all')} value={inr(d?.totalPaise)} />
        <Stat label={t('Already late')} value={inr(d?.latePaise)} />
        <Stat label={t('Due in 7 days')} value={inr(d?.weekPaise)} />
        <Stat label={t('Our advances with suppliers')} value={inr(d?.advancePaise)} />
      </StatRow>
      {pay && <PayForm key={pay.id} supplier={{ id: pay.supplierId, name: pay.supplier }} bill={{ id: pay.id, number: billName(pay) }} duePaise={pay.duePaise} onClose={() => setPay(null)} onDone={() => { setPay(null); refetch(); }} />}
      <Card title={t('Bills to pay, the earliest first')} actions={<Button size="sm" variant="outline" onClick={() => downloadFile(`${BUY}/payables.csv`, 'to-pay.csv').catch((e) => setErr(errorText(e)))}>{t('Download')}</Button>}>
        <DataTable rows={error ? [] : d?.rows} rowKey={(r) => r.id} empty={t('Nothing to pay.')} columns={columns} />
      </Card>
      {!!d?.suppliers.length && <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card title={t('Supplier by supplier')}>
          <DataTable rows={d.suppliers} rowKey={(s) => s.supplierId} columns={[
            { key: 'name', label: t('Supplier'), render: (s) => <Link href={`/app/purchases/suppliers/${s.supplierId}`}>{s.name}</Link> },
            { key: 'due', label: t('To pay'), align: 'right', render: (s) => (s.duePaise ? <b>{inr(s.duePaise, 2)}</b> : <span className="text-ok">{t('{amount} advance', { amount: inr(s.advancePaise, 2) })}</span>) },
            { key: 'bills', label: t('Bills'), render: (s) => s.bills },
            { key: 'next', label: t('Next due'), render: (s) => dayText(s.nextDue) },
            { key: 'late', label: t('Late'), align: 'right', render: (s) => (s.latePaise ? inr(s.latePaise, 2) : '—') },
          ]} />
        </Card>
        <Card title={t('How late')}>
          <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-2 text-sm">{AGE_BUCKETS.map((b) => <div key={b} className="contents"><dt>{t(AGES[b])}</dt><dd className="m-0 text-right tabular-nums">{inr(d.ageing[b])}</dd></div>)}</dl>
        </Card>
      </div>}
    </div>
  );
}

const Search = ({ q, onChange, label }: { q: string; onChange: (v: string) => void; label: string }) => <Input className="max-w-xs" aria-label={label} placeholder={label} value={q} onChange={(e) => onChange(e.target.value)} />;

export function Bills({ version }: { version: number }) {
  const [f, setF] = useState({ view: 'all', q: '' });
  const [range, setRange] = useState({ from: `${today().slice(0, 8)}01`, to: today() });
  const [err, setErr] = useState('');
  const { data, error } = useApi<BillRow[]>(`${BUY}/bills?${new URLSearchParams(f)}`, { deps: [version] });
  return (
    <div className="flex flex-col gap-4">
      <Card title={t('Purchase bills')} actions={<div className="flex flex-wrap gap-2 sm:flex-nowrap"><Select className="w-auto" aria-label={t('Show')} value={f.view} options={[['all', t('All bills')], ['unpaid', t('Not fully paid')], ['cancelled', t('Cancelled')]]} onChange={(e) => setF({ ...f, view: e.target.value })} /><Search q={f.q} label={t('Bill number or supplier')} onChange={(q) => setF({ ...f, q })} /></div>}>
        <DataTable rows={error ? [] : data} rowKey={(b) => b.id} empty={error?.message ?? (f.q ? t('Nothing matches.') : t('No bills yet.'))} columns={[
          { key: 'n', label: t('Bill'), render: (b) => <Link href={`/app/purchases/bills/${b.id}`}>{billName(b)}</Link> },
          { key: 's', label: t('Supplier'), render: (b) => b.supplier },
          { key: 'd', label: t('Date'), render: (b) => dayText(b.billedOn) },
          { key: 't', label: t('Total'), align: 'right', render: (b) => inr(b.totalPaise, 2) },
          { key: 'due', label: t('To pay'), align: 'right', render: (b) => (b.status === 'cancelled' ? <Badge tone="grey">{t('Cancelled')}</Badge> : b.duePaise > 0 ? <span className={b.late ? 'text-bad' : ''}>{inr(b.duePaise, 2)}</span> : <Badge tone="ok">{t('Paid')}</Badge>) },
        ]} />
      </Card>
      <Card title={t('Purchase register for your accountant')}>
        <Message kind="error">{err}</Message>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setErr(''); downloadFile(`${BUY}/register.csv?${new URLSearchParams(range)}`, `purchases-${range.from}-${range.to}.csv`).catch((x) => setErr(errorText(x))); }}>
          <Field label={t('From')}><Input type="date" required value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label={t('To')}><Input type="date" required value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <Button type="submit" variant="outline">{t('Download')}</Button>
        </form>
      </Card>
    </div>
  );
}

export function Orders({ version }: { version: number }) {
  const [f, setF] = useState({ view: 'open', q: '' });
  const { data, error } = useApi<OrderRow[]>(`${BUY}/orders?${new URLSearchParams(f)}`, { deps: [version] });
  return (
    <Card title={t('Purchase orders')} actions={<div className="flex flex-wrap gap-2 sm:flex-nowrap"><Select className="w-auto" aria-label={t('Show')} value={f.view} options={[['open', t('Still to come')], ['all', t('All orders')]]} onChange={(e) => setF({ ...f, view: e.target.value })} /><Search q={f.q} label={t('Order number or supplier')} onChange={(q) => setF({ ...f, q })} /></div>}>
      <DataTable rows={error ? [] : data} rowKey={(o) => o.id} empty={error?.message ?? (f.q ? t('Nothing matches.') : t('No orders here.'))} columns={[
        { key: 'n', label: t('Order'), render: (o) => <Link href={`/app/purchases/orders/${o.id}`}>{o.number}</Link> },
        { key: 's', label: t('Supplier'), render: (o) => o.supplier },
        { key: 'e', label: t('Needed by'), render: (o) => <>{dayText(o.expectedOn)} {o.late && <Badge tone="bad">{t('Late')}</Badge>}</> },
        { key: 'a', label: t('Arrived'), render: (o) => t('{n} of {all}', { n: o.arrived, all: o.qty }) },
        { key: 'x', label: t('Status'), render: (o) => orderBadge(o.status) },
        { key: 't', label: t('Total'), align: 'right', render: (o) => inr(o.totalPaise, 2) },
      ]} />
    </Card>
  );
}

export function Suppliers({ version }: { version: number }) {
  const [f, setF] = useState({ archived: '0', q: '' });
  const { data, error } = useApi<SupplierRow[]>(`${BUY}/suppliers?${new URLSearchParams(f)}`, { deps: [version] });
  return (
    <Card title={t('Suppliers')} actions={<div className="flex flex-wrap gap-2 sm:flex-nowrap"><Select className="w-auto" aria-label={t('Show')} value={f.archived} options={[['0', t('In use')], ['1', t('Archived')]]} onChange={(e) => setF({ ...f, archived: e.target.value })} /><Search q={f.q} label={t('Name, GSTIN or mobile')} onChange={(q) => setF({ ...f, q })} /></div>}>
      <DataTable rows={error ? [] : data} rowKey={(s) => s.id} empty={error?.message ?? (f.q ? t('Nothing matches.') : t('No suppliers yet. Add the first one.'))} columns={[
        { key: 'n', label: t('Name'), render: (s) => <><Link href={`/app/purchases/suppliers/${s.id}`}>{s.name}</Link>{s.gstin && <div className="text-xs text-muted-foreground">{s.gstin}</div>}</> },
        { key: 'c', label: t('Contact'), render: (s) => [s.contactName, s.mobile].filter(Boolean).join(' · ') || '—' },
        { key: 'p', label: t('Days to pay'), render: (s) => s.payDays ?? '—' },
        { key: 'd', label: t('To pay'), align: 'right', render: (s) => (s.duePaise ? inr(s.duePaise, 2) : s.advancePaise ? <span className="text-ok">{t('{amount} advance', { amount: inr(s.advancePaise, 2) })}</span> : '—') },
      ]} />
    </Card>
  );
}
