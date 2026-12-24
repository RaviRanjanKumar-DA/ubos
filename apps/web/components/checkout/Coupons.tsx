'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { dayText, type CheckoutData, type CouponRow } from '@/lib/checkout';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { CouponForm } from './CouponForm';

function state(c: CouponRow): [string, 'ok' | 'grey' | 'brand'] {
  const now = new Date().toISOString();
  if (!c.isActive) return ['Switched off', 'grey'];
  if (c.endsAt && c.endsAt < now) return ['Over', 'grey'];
  if (c.maxUses !== null && c.uses >= c.maxUses) return ['Used up', 'grey'];
  return c.startsAt && c.startsAt > now ? ['Starts later', 'brand'] : ['Can be used', 'ok'];
}

export function Coupons({ data, reload }: { data: CheckoutData; reload: () => void }) {
  const [open, setOpen] = useState<CouponRow | 'new' | null>(null);
  const [err, setErr] = useState('');
  const names = new Map(data.products.map((p) => [p.id, p.name]));
  const remove = async (c: CouponRow) => {
    if (!(await askConfirm(t('Remove the coupon {name}?', { name: c.code })))) return;
    setErr('');
    try { await api(`/api/v1/checkout/coupons/${c.id}/archive`, { method: 'POST' }); reload(); } catch (x) { setErr(t(errorText(x))); }
  };
  if (open) return <Card title={open === 'new' ? t('New coupon') : open.code}><CouponForm key={open === 'new' ? 'new' : open.id} coupon={open === 'new' ? undefined : open} products={data.products} onCancel={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} /></Card>;
  return (
    <Card title={t('Coupons')} actions={data.canEdit && <Button size="sm" onClick={() => setOpen('new')}>{t('New coupon')}</Button>}>
      <Message kind="error">{err}</Message>
      <DataTable<CouponRow> rows={data.coupons} rowKey={(c) => c.id} empty={t('No coupons yet. Coupons are used on your checkout pages.')} columns={[
        { key: 'code', label: t('Code'), render: (c) => <><b>{c.code}</b><div className="text-xs text-muted-foreground">{c.packageIds.length ? c.packageIds.map((id) => names.get(id)).filter(Boolean).join(', ') : t('All products')}</div></> },
        { key: 'off', label: t('Takes off'), render: (c) => <>{c.kind === 'flat' ? inr(c.value) : `${c.value}%`}<div className="text-xs text-muted-foreground">{[c.maxOffPaise ? t('at most {amount}', { amount: inr(c.maxOffPaise) }) : '', c.minOrderPaise ? t('from {amount}', { amount: inr(c.minOrderPaise) }) : ''].filter(Boolean).join(' · ')}</div></> },
        { key: 'state', label: t('Status'), render: (c) => { const [label, tone] = state(c); return <><Badge tone={tone}>{t(label)}</Badge>{c.endsAt && <div className="text-xs text-muted-foreground">{t('until {day}', { day: dayText(c.endsAt) })}</div>}</>; } },
        { key: 'uses', label: t('Used'), align: 'right', render: (c) => `${c.uses}${c.maxUses ? ` / ${c.maxUses}` : ''}` },
        { key: 'given', label: t('Discount given'), align: 'right', render: (c) => inr(c.offPaise) },
        { key: 'sum', label: t('Sales'), align: 'right', render: (c) => inr(c.soldPaise) },
        ...(data.canEdit ? [{ key: 'go', label: '', align: 'right' as const, render: (c: CouponRow) => <span className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => setOpen(c)}>{t('Change')}</Button><Button size="sm" variant="ghost" onClick={() => remove(c)}>{t('Remove')}</Button></span> }] : []),
      ]} />
    </Card>
  );
}
