'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MEMBERSHIP_EVERY } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import type { Plan, PlanList } from '@/lib/memberships';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { CopyLink } from './CopyLink';
import { PlanForm } from './PlanForm';

export function Plans({ data, reload }: { data: PlanList; reload: () => void }) {
  const [open, setOpen] = useState<Plan | 'new' | null>(null);
  const [err, setErr] = useState('');
  const remove = async (p: Plan) => {
    if (!(await askConfirm(t('Remove the plan {name}?', { name: p.name })))) return;
    setErr('');
    try { await api(`/api/v1/memberships/plans/${p.id}/archive`, { method: 'POST' }); reload(); } catch (x) { setErr(t(errorText(x))); }
  };
  if (!data.hasBilling) return <Card><p className="m-0 text-sm">{t('Every payment gets a GST bill, so add your billing details first.')} <Link href="/app/invoices">{t('Invoices')}</Link></p></Card>;
  if (open) return <Card title={open === 'new' ? t('New plan') : open.name}><PlanForm key={open === 'new' ? 'new' : open.id} plan={open === 'new' ? undefined : open} products={data.products} connected={data.connected} onCancel={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} /></Card>;
  return (
    <Card title={t('Plans')} actions={data.canEdit && !!data.products.length && <Button size="sm" onClick={() => setOpen('new')}>{t('New plan')}</Button>}>
      <Message kind="error">{err}</Message>
      <DataTable<Plan> rows={data.plans} rowKey={(p) => p.id} empty={data.products.length ? t('No plans yet. A plan says what is paid, how often, and for which product.') : <>{t('Add a product first.')} <Link href="/app/products">{t('Products & prices')}</Link></>} columns={[
        { key: 'name', label: t('Plan'), render: (p) => <>{p.name}<div className="text-xs text-muted-foreground">{p.package.name}</div></> },
        { key: 'price', label: t('Price'), render: (p) => <>{inr(p.pricePaise)}<div className="text-xs text-muted-foreground">{t(MEMBERSHIP_EVERY[p.every].label)}{p.cycles ? ` · ${t('{n} payments', { n: p.cycles })}` : ''}{p.trialDays ? ` · ${t('{n} days free', { n: p.trialDays })}` : ''}</div></> },
        { key: 'n', label: t('Members'), align: 'right', render: (p) => p.members },
        { key: 'page', label: t('Join page'), render: (p) => (p.isOpen ? <CopyLink url={p.joinUrl} label={t('Copy link')} /> : <Badge tone="grey">{t('Closed')}</Badge>) },
        ...(data.canEdit ? [{ key: 'go', label: '', align: 'right' as const, render: (p: Plan) => <span className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => setOpen(p)}>{t('Change')}</Button>{!p.members && <Button size="sm" variant="ghost" onClick={() => remove(p)}>{t('Remove')}</Button>}</span> }] : []),
      ]} />
    </Card>
  );
}
