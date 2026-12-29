'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { Badge, Button, Card, DataTable, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { priceInr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { STORE, type StoreHome, type StoreItem } from '@/lib/store';
import { ProductWindow } from './ProductWindow';

/** Which products of the product list the store shows. */
export function ProductsTab({ home, reload }: { home: StoreHome; reload: () => void }) {
  const { version } = useShell(), { data: rows, error, refetch } = useApi<StoreItem[]>(`${STORE}/products`, { deps: [version] });
  const [q, setQ] = useState(''), [ids, setIds] = useState<string[]>([]), [open, setOpen] = useState<string | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const shown = (rows ?? []).filter((p) => `${p.name} ${p.category ?? ''} ${p.variantGroup ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), can = home.canProducts, one = rows?.find((p) => p.id === open);
  const put = async (inStore: boolean) => { setBusy(true); setErr(''); try { await api(`${STORE}/products`, { method: 'POST', body: { ids, inStore } }); setIds([]); refetch(); reload(); } catch (e) { setErr(errorText(e)); } setBusy(false); };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {can && <><Button size="sm" disabled={busy || !ids.length} onClick={() => put(true)}>{t('Put in the store')}{ids.length ? ` (${ids.length})` : ''}</Button><Button size="sm" variant="outline" disabled={busy || !ids.length} onClick={() => put(false)}>{t('Take out')}</Button><Button size="sm" variant="ghost" onClick={() => setIds(ids.length ? [] : shown.slice(0, 500).map((p) => p.id))}>{ids.length ? t('Choose none') : t('Choose all')}</Button></>}
        <Link className="text-sm" href="/app/products">{t('New product or price')}</Link>
        <Input className="w-full sm:ml-auto sm:w-64" type="search" value={q} placeholder={t('Search')} aria-label={t('Search')} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Message kind="error">{err || error?.message}</Message>
      <Card>
        <DataTable rows={rows ? shown : error ? [] : null} rowKey={(p) => p.id} empty={t('No products yet.')} columns={[
          ...(can ? [{ key: 'pick', label: '', render: (p: StoreItem) => <input type="checkbox" aria-label={p.name} checked={ids.includes(p.id)} onChange={() => setIds(ids.includes(p.id) ? ids.filter((x) => x !== p.id) : [...ids, p.id])} /> }] : []),
          { key: 'name', label: t('Product'), render: (p) => <><button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-primary underline [font-family:inherit]" onClick={() => setOpen(p.id)}>{p.name}</button>{p.variantGroup && <span className="block text-xs text-muted-foreground">{p.variantGroup}{p.variantName && `: ${p.variantName}`}</span>}</> },
          { key: 'cat', label: t('Category'), render: (p) => p.category ?? '' },
          { key: 'price', label: t('Price'), align: 'right', render: (p) => priceInr(p.offerPaise ?? p.mrpPaise) },
          { key: 'photos', label: t('Photos'), align: 'right', render: (p) => p.photos.length || <span className="text-muted-foreground">{t('none')}</span> },
          { key: 'in', label: t('Store'), render: (p) => (p.inStore ? <Badge tone="ok">{t('In the store')}</Badge> : null) },
        ]} />
      </Card>
      {one && <ProductWindow p={one} home={home} onClose={() => setOpen(null)} onChanged={() => { refetch(); reload(); }} />}
    </>
  );
}
