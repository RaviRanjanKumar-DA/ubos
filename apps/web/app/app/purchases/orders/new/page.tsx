'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { computePurchase } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { BillLines, BillTotals } from '@/components/finance/BillLines';
import { PickWorkspace } from '@/components/PickWorkspace';
import { SupplierPicker } from '@/components/purchases/SupplierPicker';
import { Button, Card, Field, Input, Message, PageHeader } from '@/components/ui';
import { emptyLine, type BillLine } from '@/lib/bill-lines';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { BUY, buy, lowLines, ratesFor, readBuyLines, sameState, today, toLine, type BuyOptions, type OrderView, type SupplierRow } from '@/lib/purchases';
import { useApi } from '@/lib/query';

/** A new purchase order, or changes to one that was not sent yet (?edit=). */
export default function NewPurchaseOrder() {
  const { me, version } = useShell();
  const router = useRouter();
  const on = !!me.currentWorkspaceId;
  const { data: o, error } = useApi<BuyOptions>(on ? `${BUY}/options` : null, { deps: [version] });
  const { data: suppliers, refetch } = useApi<SupplierRow[]>(on ? `${BUY}/suppliers` : null, { deps: [version] });
  const [lines, setLines] = useState<BillLine[]>([emptyLine()]);
  const [f, setF] = useState({ supplierId: '', expectedOn: '', note: '', orderedOn: today() });
  const [edit, setEdit] = useState<{ id: string; number: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!on) return;
    const q = new URLSearchParams(window.location.search), id = q.get('edit'), supplierId = q.get('supplier');
    if (id) buy<OrderView>(`/orders/${id}`).then((x) => { setEdit(x); setF({ supplierId: x.supplier.id, expectedOn: x.expectedOn ?? '', note: x.note ?? '', orderedOn: x.orderedOn }); setLines(x.items.map((i) => toLine(i))); }).catch((e) => setErr(errorText(e)));
    else if (supplierId) setF((x) => ({ ...x, supplierId }));
  }, [on]);

  const title = edit ? t('Change order {number}', { number: edit.number }) : t('New purchase order');
  if (!on) return <><PageHeader title={title} /><PickWorkspace text={t('Purchases belong to a business line.')} /></>;
  if (!o || !suppliers) return <><PageHeader title={title} /><Message kind="error">{error?.message}</Message></>;
  const s = suppliers.find((x) => x.id === f.supplierId) ?? null, rates = ratesFor(o, s), items = readBuyLines(lines, rates, false);
  const sums = computePurchase(items, { intraState: sameState(o.own.stateCode, s) })!, low = lowLines(o.products);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await buy<{ id: string }>(edit ? `/orders/${edit.id}` : '/orders', edit ? 'PUT' : 'POST', { ...f, expectedOn: f.expectedOn || null, note: f.note || null, items }); router.push(`/app/purchases/orders/${r.id}`); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <form onSubmit={save}>
      <PageHeader title={title} note={t('Tell the supplier exactly what you want and at what price.')} actions={<Link className="btn ghost" href="/app/purchases?tab=orders">{t('Go back')}</Link>} />
      <Message kind="error">{err}</Message>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card title={t('Items')} actions={low.length > 0 ? <Button size="sm" variant="outline" onClick={() => setLines([...lines.filter((l) => l.description && !low.some((x) => x.packageId === l.packageId)), ...low])}>{t('Add what is running low ({n})', { n: low.length })}</Button> : undefined}>
          <BillLines lines={lines} rates={rates} products={o.products} onChange={setLines} />
          <BillTotals b={sums} />
        </Card>
        <Card title={t('Supplier and date')}>
          <div className="flex flex-col gap-3">
            <SupplierPicker rows={suppliers} value={f.supplierId} canPay={o.canPay} onPick={(supplierId) => setF({ ...f, supplierId })} onAdded={async (supplierId) => { await refetch(); setF({ ...f, supplierId }); }} />
            <Field label={t('Needed by')}><Input type="date" min={f.orderedOn} value={f.expectedOn} onChange={(e) => setF({ ...f, expectedOn: e.target.value })} /></Field>
            <Field label={t('Note for the supplier')}><Input maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <Button type="submit" disabled={busy || !f.supplierId || !items.every((i) => i.description && i.qty)}>{busy ? t('Saving…') : `${t('Save order')} · ${inr(sums.totalPaise, 2)}`}</Button>
          </div>
        </Card>
      </div>
    </form>
  );
}
