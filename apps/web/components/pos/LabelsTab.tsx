'use client';

import { useMemo, useState } from 'react';
import { findProducts } from '@ubos/shared';
import { askText } from '@/components/Dialogs';
import { Button, Card, DataTable, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { POS, rs, send } from '@/lib/pos';
import { useApi } from '@/lib/query';
import { t } from '@/lib/i18n';
import { usePrint } from './print';
import { Label, LABEL_SIZES, LabelSheet, type LabelProduct } from './LabelSheet';

/** Barcodes for products and labels to stick on them. */
export function LabelsTab() {
  const { data: d, error, refetch } = useApi<{ shop: string; rows: LabelProduct[] }>(`${POS}/products`), { print, area } = usePrint();
  const [q, setQ] = useState(''), [want, setWant] = useState<Record<string, number>>({}), [sizeKey, setSizeKey] = useState('r50'), [price, setPrice] = useState(true), [skip, setSkip] = useState('0'), [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const size = LABEL_SIZES.find((s) => s.key === sizeKey)!, rows = useMemo(() => findProducts(d?.rows ?? [], q, 200).rows, [d, q]);
  const list = (d?.rows ?? []).filter((p) => want[p.id] > 0).map((p) => ({ p, n: want[p.id] })), without = list.filter((x) => !x.p.barcode), count = list.reduce((n, x) => n + x.n, 0), noCode = (d?.rows ?? []).filter((p) => !p.barcode);
  const act = async (fn: () => Promise<string | null>) => { setMsg(null); try { const text = await fn(); await refetch(); if (text) setMsg({ kind: 'notice', text }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } };
  const make = (ids: string[]) => act(async () => { let n = 0; for (let i = 0; i < ids.length; i += 500) n += (await send<{ made: number }>(`${POS}/products/barcodes`, { ids: ids.slice(i, i + 500) })).made; return t('{n} barcodes made.', { n }); });
  const type = async (p: LabelProduct, what: 'barcode' | 'hsnSac') => { const v = await askText(what === 'barcode' ? t('Scan or type the barcode that is on {name}', { name: p.name }) : t('HSN or SAC code of {name}', { name: p.name }), p[what] ?? ''); if (v !== null) act(async () => { await send(`${POS}/products/${p.id}`, { [what]: v.trim() || null }, 'PATCH'); return null; }); };
  const link = 'cursor-pointer border-0 bg-transparent p-0 text-left text-sm text-brand [font-family:inherit]';
  return (
    <>
      <Message kind={msg?.kind ?? 'error'}>{msg?.text ?? error?.message}</Message>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card title={t('Products')} actions={noCode.length > 0 && <Button size="sm" variant="outline" onClick={() => make(noCode.map((p) => p.id))}>{t('Make barcodes for {n} products', { n: noCode.length })}</Button>}>
          <Input className="mb-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search products')} aria-label={t('Search products')} />
          <DataTable rows={d ? rows : error ? [] : null} rowKey={(p) => p.id} empty={t('No products found.')} columns={[
            { key: 'n', label: t('Product'), render: (p) => <><b className="font-medium">{p.name}</b>{p.code && <span className="muted text-xs"> · {p.code}</span>}</> },
            { key: 'l', label: t('Labels'), render: (p) => <input className="input h-8 w-16 px-1 text-center" inputMode="numeric" placeholder="0" aria-label={t('How many labels of {name}', { name: p.name })} value={want[p.id] || ''} onChange={(e) => setWant({ ...want, [p.id]: Math.min(1000, Number(e.target.value.replace(/\D/g, ''))) })} /> },
            { key: 'b', label: t('Barcode'), render: (p) => <button type="button" className={link} onClick={() => type(p, 'barcode')}>{p.barcode ?? t('Add')}</button> },
            { key: 'h', label: t('HSN / SAC'), render: (p) => <button type="button" className={link} onClick={() => type(p, 'hsnSac')}>{p.hsnSac ?? t('Add')}</button> },
            { key: 'p', label: t('Price with GST'), align: 'right', render: (p) => rs(p.pricePaise) },
          ]} />
        </Card>
        <Card title={t('Print labels')}>
          <div className="flex flex-col gap-4">
            <Field label={t('Size')}><Select value={sizeKey} onChange={(e) => setSizeKey(e.target.value)} options={LABEL_SIZES.map((s) => [s.key, t(s.name)])} /></Field>
            {size.perPage > 1 && <Field label={t('Labels already used on the first sheet')}><Input inputMode="numeric" value={skip} onChange={(e) => setSkip(String(Math.min(size.perPage - 1, Number(e.target.value.replace(/\D/g, '')))))} /></Field>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={price} onChange={(e) => setPrice(e.target.checked)} />{t('Show the price')}</label>
            {list.find((x) => x.p.barcode) && <div className="w-fit max-w-full overflow-x-auto border border-border"><Label p={list.find((x) => x.p.barcode)!.p} size={size} shop={d?.shop ?? ''} price={price} /></div>}
            {without.length > 0 ? <Button onClick={() => make(without.map((x) => x.p.id))}>{t('First make {n} barcodes', { n: without.length })}</Button> : <Button disabled={!count || count > 5000} onClick={() => print(<LabelSheet list={list} size={size} shop={d?.shop ?? ''} price={price} skip={Number(skip)} />, size.page)}>{count ? t('Print {n} labels', { n: count }) : t('Say how many labels you want')}</Button>}
            <p className="muted m-0 text-xs">{t('In the print window choose the label printer, 100 % size and no margins.')}</p>
          </div>
        </Card>
      </div>
      {area}
    </>
  );
}
