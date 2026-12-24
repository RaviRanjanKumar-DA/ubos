'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CHECKOUT_STATUSES } from '@ubos/shared';
import { api } from '@/lib/api';
import { dayText, type CheckoutData, type OrderRow } from '@/lib/checkout';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { Badge, Button, Card, DataTable, Input, Message, Select } from '@/components/ui';

export function Orders({ data }: { data: CheckoutData }) {
  const [f, setF] = useState({ q: '', state: '', pageId: '', couponId: '' });
  const [err, setErr] = useState('');
  const query = new URLSearchParams(Object.entries({ ...f, q: f.q.trim() }).filter(([, v]) => v)).toString();
  const { data: rows, error, refetch } = useApi<OrderRow[]>(`/api/v1/checkout/orders${query ? `?${query}` : ''}`);
  const bill = async (o: OrderRow) => { setErr(''); try { await api(`/api/v1/checkout/orders/${o.id}/bill`, { method: 'POST' }); } catch (x) { setErr(t(errorText(x))); } refetch(); };
  return (
    <Card title={t('Orders')}>
      <div className="mb-3 grid gap-2 sm:grid-cols-4">
        <Input type="search" aria-label={t('Search')} placeholder={t('Search')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <Select aria-label={t('Status')} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} options={[['', t('All orders')], ...Object.entries(CHECKOUT_STATUSES).map(([k, s]): [string, string] => [k, t(s.label)])]} />
        <Select aria-label={t('Page')} value={f.pageId} onChange={(e) => setF({ ...f, pageId: e.target.value })} options={[['', t('All pages')], ...data.pages.map((p): [string, string] => [p.id, p.title])]} />
        <Select aria-label={t('Coupon')} value={f.couponId} onChange={(e) => setF({ ...f, couponId: e.target.value })} options={[['', t('All coupons')], ...data.coupons.map((c): [string, string] => [c.id, c.code])]} />
      </div>
      <Message kind="error">{err || error?.message}</Message>
      <DataTable<OrderRow> rows={rows ?? (error ? [] : null)} rowKey={(o) => o.id} empty={query ? t('Nothing found.') : t('No orders yet.')} columns={[
        { key: 'who', label: t('Buyer'), render: (o) => <><Link className="font-medium" href={`/app/leads/${o.leadId}`}>{o.name}</Link><div className="text-xs text-muted-foreground">{[o.mobile, dayText(o.paidAt ?? o.createdAt)].filter(Boolean).join(' · ')}</div></> },
        { key: 'what', label: t('Bought'), render: (o) => <>{o.items.join(' + ')}<div className="text-xs text-muted-foreground">{o.page}</div></> },
        { key: 'total', label: t('Amount'), align: 'right', render: (o) => <>{inr(o.totalPaise)}{o.coupon && <div className="text-xs text-muted-foreground">{o.coupon}: −{inr(o.offPaise)}</div>}</> },
        { key: 'status', label: t('Status'), render: (o) => <><Badge tone={CHECKOUT_STATUSES[o.status].tone}>{t(CHECKOUT_STATUSES[o.status].label)}</Badge>{o.status === 'parts' && <div className="text-xs text-muted-foreground">{t('{paid} paid', { paid: inr(o.paidPaise) })}{o.nextDueAt ? ` · ${t('next on {day}', { day: dayText(o.nextDueAt) })}` : ''}</div>}</> },
        { key: 'bill', label: t('Bill'), render: (o) => (o.invoice ? <Link href={`/app/invoices/${o.invoice.id}`}>{o.invoice.number}</Link> : o.problem ? <span className="text-xs">{t(o.problem)}{data.canEdit && <Button size="sm" variant="outline" className="mt-1" onClick={() => bill(o)}>{t('Make bill')}</Button>}</span> : '—') },
      ]} />
    </Card>
  );
}
