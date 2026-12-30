'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { computePurchase, EVIDENCE_MAX_BYTES, type LotIn } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { BillLines, BillTotals } from '@/components/finance/BillLines';
import { PickWorkspace } from '@/components/PickWorkspace';
import { SupplierPicker } from '@/components/purchases/SupplierPicker';
import { LotsInput } from '@/components/stock/LotsInput';
import { Button, Card, Field, Input, Message, PageHeader, Select } from '@/components/ui';
import { emptyLine, type BillLine } from '@/lib/bill-lines';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { cleanLots } from '@/lib/lots';
import { inr, toPaise } from '@/lib/money';
import { attachBill, BUY, buy, defaultDue, PAY_MODES, ratesFor, readBuyLines, sameState, today, toLine, type BillView, type BuyOptions, type OrderView, type SupplierRow } from '@/lib/purchases';
import { useApi } from '@/lib/query';

/** Enter a supplier's bill: from an order, as a corrected copy, or from scratch. */
export default function NewPurchaseBill() {
  const { me, version } = useShell();
  const router = useRouter();
  const on = !!me.currentWorkspaceId;
  const { data: o, error } = useApi<BuyOptions>(on ? `${BUY}/options` : null, { deps: [version] });
  const { data: suppliers, refetch } = useApi<SupplierRow[]>(on ? `${BUY}/suppliers` : null, { deps: [version] });
  const [lines, setLines] = useState<BillLine[]>([emptyLine()]);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [f, setF] = useState({ supplierId: '', number: '', billedOn: today(), due: null as string | null, total: '', note: '', loc: '' });
  const [is, setIs] = useState({ gstInside: false, reverseCharge: false, claim: true, arrived: true });
  const [pay, setPay] = useState({ mode: '', amount: '', reference: '' });
  const [file, setFile] = useState<File | null>(null);
  const [lots, setLots] = useState<Record<string, LotIn[]>>({}); // by line and product
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  // Opened from an order (what is not billed yet), a cancelled bill (its copy) or a supplier.
  useEffect(() => {
    if (!on) return;
    const q = new URLSearchParams(window.location.search), from = q.get('order'), copy = q.get('copy'), supplierId = q.get('supplier');
    if (from) buy<OrderView>(`/orders/${from}`).then((x) => { const open = x.items.filter((i) => i.billedQty < i.qty); setOrder(x); set({ supplierId: x.supplier.id }); if (open.length) setLines(open.map((i) => ({ ...toLine(i, i.qty - i.billedQty), orderItemId: i.id }))); }).catch((e) => setErr(errorText(e)));
    else if (copy) buy<BillView>(`/bills/${copy}`).then((b) => { set({ supplierId: b.supplier.id, number: b.number, billedOn: b.billedOn, note: b.note ?? '' }); setIs((x) => ({ ...x, reverseCharge: b.reverseCharge, claim: b.gstClaimable })); setLines(b.items.map((i) => toLine(i))); }).catch((e) => setErr(errorText(e)));
    else if (supplierId) set({ supplierId });
  }, [on]);
  useEffect(() => { if (o?.locations.length) setF((x) => ({ ...x, loc: x.loc || o.locations[0].id })); }, [o]);

  const title = t('New purchase bill');
  if (!on) return <><PageHeader title={title} /><PickWorkspace text={t('Purchases belong to a business line.')} /></>;
  if (!o || !suppliers) return <><PageHeader title={title} /><Message kind="error">{error?.message}</Message></>;

  const s = suppliers.find((x) => x.id === f.supplierId) ?? null, rates = ratesFor(o, s, is.reverseCharge);
  const items = readBuyLines(lines, rates, is.gstInside), typed = toPaise(f.total);
  const own = { intraState: sameState(o.own.stateCode, s), reverseCharge: is.reverseCharge };
  const sums = computePurchase(items, own)!, final = computePurchase(items, { ...own, typedTotalPaise: typed }) ?? sums;
  const wrongTotal = typed !== null && !computePurchase(items, { ...own, typedTotalPaise: typed });
  const due = f.due ?? defaultDue(f.billedOn, s), paid = pay.mode ? toPaise(pay.amount) ?? final.totalPaise : 0;
  const stockable = items.some((i) => o.products.find((p) => p.id === i.packageId)?.counted) && o.locations.length > 0;
  const missing = order?.items.some((i) => i.receivedQty < i.qty);
  const check = (k: keyof typeof is, label: string) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={is[k]} onChange={(e) => setIs({ ...is, [k]: e.target.checked })} />{label}</label>;

  const into = stockable && f.loc !== 'no' && (!order || is.arrived) ? f.loc || null : null;
  const lotKey = (n: number) => `${n}:${items[n]?.packageId}`;
  const numbered = into ? items.map((i, n) => ({ n, i, kind: o.products.find((p) => p.id === i.packageId)?.lotKind ?? 'none' })).filter((x) => x.kind !== 'none') : [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (file && file.size > EVIDENCE_MAX_BYTES) { setErr(t('Choose a file under 10 MB')); return; }
    setBusy(true);
    let id = '';
    try {
      ({ id } = await buy<{ id: string }>('/bills', 'POST', {
        supplierId: f.supplierId, orderId: order?.id ?? null, number: f.number, billedOn: f.billedOn, dueOn: due || null, items: items.map((i, n) => ({ ...i, orderItemId: lines[n].orderItemId ?? null, lots: into ? cleanLots(lots[lotKey(n)] ?? []) : [] })), reverseCharge: is.reverseCharge, gstClaimable: is.claim, totalPaise: typed, note: f.note || null,
        locationId: into, arrived: !!missing && is.arrived, pay: paid > 0 ? { amountPaise: paid, mode: pay.mode, reference: pay.reference || null } : null,
      }));
      if (file) await attachBill(id, file);
      router.push(`/app/purchases/bills/${id}`);
    } catch (x) {
      if (id) router.push(`/app/purchases/bills/${id}?file=failed`); // the bill is in; only its photo is missing
      else { setErr(errorText(x)); setBusy(false); }
    }
  };

  return (
    <form onSubmit={save}>
      <PageHeader title={title} note={order ? t('For order {number}', { number: order.number }) : t('Type it as it stands on the supplier’s bill.')} actions={<Link className="btn ghost" href="/app/purchases?tab=bills">{t('Go back')}</Link>} />
      <Message kind="error">{err}</Message>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('Supplier and bill')}>
            <div className="flex flex-col gap-3">
              <SupplierPicker rows={suppliers} value={f.supplierId} canPay={o.canPay} onPick={(supplierId) => set({ supplierId })} onAdded={async (id) => { await refetch(); set({ supplierId: id }); }} />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('Bill number')}><Input required maxLength={40} value={f.number} onChange={(e) => set({ number: e.target.value })} /></Field>
                <Field label={t('Bill date')}><Input required type="date" max={today()} value={f.billedOn} onChange={(e) => set({ billedOn: e.target.value })} /></Field>
                <Field label={t('Due on')}><Input type="date" min={f.billedOn} value={due} onChange={(e) => set({ due: e.target.value })} /></Field>
              </div>
            </div>
          </Card>
          <Card title={t('Items')}>
            <BillLines lines={lines} rates={rates} products={o.products} onChange={setLines} />
            <div className="mt-3 flex flex-col gap-2">
              {rates.length > 1 && check('gstInside', t('These prices already include GST'))}
              {check('reverseCharge', t('Reverse charge: we pay the GST ourselves'))}
              {o.own.registered && sums.cgstPaise + sums.igstPaise > 0 && check('claim', t('We claim this GST back (input credit)'))}
            </div>
            <BillTotals b={final} />
            {is.reverseCharge && <p className="text-xs text-muted-foreground">{t('The GST above is not paid to the supplier, so it is not in the total.')}</p>}
          </Card>
          {numbered.length > 0 && (
            <Card title={t('Batch and serial numbers')}>
              <div className="flex flex-col gap-4">{numbered.map(({ n, i, kind }) => <div key={lotKey(n)}><b>{i.description}</b><LotsInput kind={kind} qty={i.qty} value={lots[lotKey(n)] ?? []} onChange={(v) => setLots({ ...lots, [lotKey(n)]: v })} /></div>)}</div>
            </Card>
          )}
        </div>
        <Card title={t('Total, goods and payment')}>
          <div className="flex flex-col gap-3">
            <Field label={t('Total on the bill ₹ (optional)')} hint={wrongTotal ? <span className="text-bad">{t('This does not fit the items. Check quantity, rate and GST.')}</span> : t('Only if their rounding is different.')}><Input inputMode="decimal" placeholder={String(sums.totalPaise / 100)} value={f.total} onChange={(e) => set({ total: e.target.value })} /></Field>
            {order && missing && check('arrived', t('The goods came with this bill'))}
            {stockable && (!order || (missing && is.arrived)) && <Field label={t('Into stock at')} hint={t('Only products whose stock is counted.')}><Select value={f.loc} options={[...o.locations.map((l): [string, string] => [l.id, l.name]), ['no', t('Not into stock')]]} onChange={(e) => set({ loc: e.target.value })} /></Field>}
            <Field label={t('Photo or PDF of the bill (optional)')}><Input type="file" accept="image/png,image/jpeg,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            {o.canPay && <Field label={t('Paid by')}><Select value={pay.mode} options={[['', t('Not paid yet')], ...PAY_MODES.map(([k, l]): [string, string] => [k, t(l)])]} onChange={(e) => setPay({ ...pay, mode: e.target.value })} /></Field>}
            {pay.mode && <div className="grid grid-cols-2 gap-3">
              <Field label={t('Amount ₹')}><Input inputMode="decimal" placeholder={String(final.totalPaise / 100)} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
              <Field label={t('Reference (optional)')}><Input maxLength={80} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
            </div>}
            <Field label={t('Note')}><Input maxLength={1000} value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
            <Button type="submit" disabled={busy || !f.supplierId || final.totalPaise <= 0 || wrongTotal || paid > final.totalPaise}>{busy ? t('Saving…') : `${t('Save bill')} · ${inr(final.totalPaise, 2)}`}</Button>
          </div>
        </Card>
      </div>
    </form>
  );
}
