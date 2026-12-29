'use client';

import { Icon } from '@/components/Icon';
import { Button, Field, Input, Select } from '@/components/ui';
import { emptyLine, type BillLine } from '@/lib/bill-lines';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';

export interface BillProduct { id: string; name: string; code: string | null; unitPaise: number | null; gstBp: number }

/** The lines of a bill: the item on its own line, its numbers below. Choosing a known product fills its price and GST. */
export function BillLines({ lines, rates, disabled, products = [], onChange }: { lines: BillLine[]; rates: number[]; disabled?: boolean; products?: BillProduct[]; onChange: (l: BillLine[]) => void }) {
  const set = (i: number, p: Partial<BillLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const name = (i: number, description: string) => {
    const p = products.find((x) => x.name === description);
    set(i, p ? { description, packageId: p.id, ...(p.unitPaise === null ? {} : { unit: String(p.unitPaise / 100) }), gstBp: rates.includes(p.gstBp) ? p.gstBp : rates[0] } : { description, packageId: null });
  };
  return (
    <div className="flex flex-col gap-3">
      {products.length > 0 && <datalist id="bill-products">{products.map((p) => <option key={p.id} value={p.name}>{[p.unitPaise === null ? '' : inr(p.unitPaise), p.code].filter(Boolean).join(' · ')}</option>)}</datalist>}
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-6 items-end gap-2 border-0 border-b border-solid border-border pb-3 md:grid-cols-[1fr_4.5rem_1fr_1fr_6rem_2.5rem]">
          <Field label={t('Item')} className="col-span-full"><Input required maxLength={300} list={products.length ? 'bill-products' : undefined} disabled={disabled} value={l.description} onChange={(e) => name(i, e.target.value)} /></Field>
          <Field label={t('HSN / SAC')} className="col-span-3 md:col-span-1"><Input inputMode="numeric" maxLength={8} disabled={disabled} value={l.hsnSac} onChange={(e) => set(i, { hsnSac: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('Qty')} className="col-span-3 md:col-span-1"><Input required inputMode="numeric" disabled={disabled} value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></Field>
          <Field label={t('Rate ₹')} className="col-span-2 md:col-span-1"><Input required inputMode="decimal" disabled={disabled} value={l.unit} onChange={(e) => set(i, { unit: e.target.value })} /></Field>
          <Field label={t('Discount ₹')} className="col-span-2 md:col-span-1"><Input inputMode="decimal" disabled={disabled} value={l.discount} onChange={(e) => set(i, { discount: e.target.value })} /></Field>
          <Field label="GST" className="col-span-2 md:col-span-1"><Select disabled={disabled} value={l.gstBp} options={rates.map((r) => [String(r), `${r / 100}%`])} onChange={(e) => set(i, { gstBp: Number(e.target.value) })} /></Field>
          {!disabled && lines.length > 1 && <Button type="button" size="sm" variant="ghost" className="col-span-6 justify-self-end md:col-span-1" aria-label={t('Remove item')} onClick={() => onChange(lines.filter((_, j) => j !== i))}><Icon name="close" className="ic" /></Button>}
        </div>
      ))}
      {!disabled && <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => onChange([...lines, emptyLine(lines.at(-1)?.gstBp)])}><Icon name="plus" className="ic" />{t('Item')}</Button>}
    </div>
  );
}

/** Taxable value, tax and total under the lines. */
export function BillTotals({ b, children }: { b: { discountPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; totalPaise: number }; children?: React.ReactNode }) {
  return (
    <div className="inv-totals">
      {b.discountPaise > 0 && <div><span>{t('Discount')}</span><span>−{inr(b.discountPaise, 2)}</span></div>}
      <div><span>{t('Taxable value')}</span><span>{inr(b.taxablePaise, 2)}</span></div>
      {b.igstPaise > 0 ? <div><span>IGST</span><span>{inr(b.igstPaise, 2)}</span></div> : <><div><span>CGST</span><span>{inr(b.cgstPaise, 2)}</span></div><div><span>SGST</span><span>{inr(b.sgstPaise, 2)}</span></div></>}
      {b.roundOffPaise !== 0 && <div><span>{t('Round off')}</span><span>{inr(b.roundOffPaise, 2)}</span></div>}
      <div className="grand"><span>{t('Total')}</span><span>{inr(b.totalPaise, 2)}</span></div>
      {children}
    </div>
  );
}
