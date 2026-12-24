'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { CheckoutData, CheckoutPageRow } from '@/lib/checkout';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { askConfirm } from '@/components/Dialogs';
import { CopyLink } from '@/components/memberships/CopyLink';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { PageForm } from './PageForm';

export function Pages({ data, reload }: { data: CheckoutData; reload: () => void }) {
  const [open, setOpen] = useState<CheckoutPageRow | 'new' | null>(null);
  const [err, setErr] = useState('');
  const remove = async (p: CheckoutPageRow) => {
    if (!(await askConfirm(t('Remove the page {name}? Its orders stay.', { name: p.title })))) return;
    setErr('');
    try { await api(`/api/v1/checkout/pages/${p.id}/archive`, { method: 'POST' }); reload(); } catch (x) { setErr(t(errorText(x))); }
  };
  if (!data.hasBilling) return <Card><p className="m-0 text-sm">{t('Every sale gets a GST bill, so add your billing details first.')} <Link href="/app/invoices">{t('Invoices')}</Link></p></Card>;
  if (open) return <Card title={open === 'new' ? t('New checkout page') : open.title}><PageForm key={open === 'new' ? 'new' : open.id} page={open === 'new' ? undefined : open} data={data} onCancel={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} /></Card>;
  return (
    <Card title={t('Checkout pages')} actions={data.canEdit && !!data.products.length && <Button size="sm" onClick={() => setOpen('new')}>{t('New checkout page')}</Button>}>
      <Message kind="error">{err}</Message>
      <DataTable<CheckoutPageRow> rows={data.pages} rowKey={(p) => p.id} empty={data.products.length ? t('No pages yet. Make one for a product and share its link: people buy and pay on it by themselves.') : <>{t('Add a product first.')} <Link href="/app/products">{t('Products & prices')}</Link></>} columns={[
        { key: 'name', label: t('Page'), render: (p) => <>{p.title}<div className="text-xs text-muted-foreground">{p.package.name}{p.package.isArchived ? ` · ${t('Product removed, so the page is closed')}` : ''}</div></> },
        { key: 'price', label: t('Price'), render: (p) => <>{inr(p.pricePaise)}<div className="text-xs text-muted-foreground">{[p.parts ? t('{n} parts', { n: p.parts }) : '', p.offerPackage ? `+ ${p.offerPackage.name}` : ''].filter(Boolean).join(' · ')}</div></> },
        { key: 'sold', label: t('Sold'), align: 'right', render: (p) => <>{p.sold}<div className="text-xs text-muted-foreground">{t('of {n} started', { n: p.started })}</div></> },
        { key: 'sum', label: t('Sales'), align: 'right', render: (p) => inr(p.soldPaise) },
        { key: 'link', label: t('Link'), render: (p) => (p.isOpen ? <CopyLink url={p.url} label={t('Copy link')} /> : <Badge tone="grey">{t('Closed')}</Badge>) },
        ...(data.canEdit ? [{ key: 'go', label: '', align: 'right' as const, render: (p: CheckoutPageRow) => <span className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => setOpen(p)}>{t('Change')}</Button><Button size="sm" variant="ghost" onClick={() => remove(p)}>{t('Remove')}</Button></span> }] : []),
      ]} />
    </Card>
  );
}
