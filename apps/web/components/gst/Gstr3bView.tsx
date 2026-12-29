'use client';

import { useState } from 'react';
import type { Tax } from '@ubos/shared';
import { GST_STATES, setOff } from '@ubos/shared';
import { Card, DataTable, Field, Input } from '@/components/ui';
import type { GstReport } from '@/lib/gst-returns';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';

const HEADS = [['igstPaise', 'IGST'], ['cgstPaise', 'CGST'], ['sgstPaise', 'SGST']] as const;
const right = 'right' as const;
type Line = { no: string; label: string; v: Partial<Tax>; strong?: boolean };
/** One table of the return, with the number it has on the portal. */
function Lines({ title, rows, taxable = true }: { title: string; rows: Line[]; taxable?: boolean }) {
  const cell = (n: number | undefined, strong?: boolean) => (n === undefined ? '—' : strong ? <b>{inr(n, 2)}</b> : inr(n, 2));
  return (
    <Card title={title}><DataTable rows={rows} rowKey={(r) => `${r.no}${r.label}`} columns={[
      { key: 'label', label: t('What'), render: (r) => <>{r.strong ? <b>{r.label}</b> : r.label}<div className="text-xs text-muted-foreground">{r.no}</div></> },
      ...(taxable ? [{ key: 'taxable', label: t('Taxable value'), align: right, render: (r: Line) => cell(r.v.taxablePaise) }] : []),
      ...HEADS.map(([k, l]) => ({ key: k, label: l, align: right, render: (r: Line) => cell(r.v[k], r.strong) })),
    ]} /></Card>
  );
}
const heads = ({ taxablePaise: _x, ...v }: Tax) => v;

/** GSTR-3B: what is owed, what can be claimed, and about how much goes out in cash. */
export function Gstr3bView({ r }: { r: GstReport }) {
  const [had, setHad] = useState({ igstPaise: '', cgstPaise: '', sgstPaise: '' });
  const g = r.gstr3b;
  if (!g) return null;
  const add = (k: keyof typeof had) => g.itcNet[k] + (toPaise(had[k]) ?? 0);
  const pay = setOff({ igstPaise: g.outward.igstPaise + g.zeroRated.igstPaise, cgstPaise: g.outward.cgstPaise, sgstPaise: g.outward.sgstPaise }, { igstPaise: add('igstPaise'), cgstPaise: add('cgstPaise'), sgstPaise: add('sgstPaise') }, g.reverseCharge);
  return (
    <>
      <Lines title={t('Sales and reverse charge')} rows={[
        { no: '3.1(a)', label: t('Taxable sales'), v: g.outward }, { no: '3.1(b)', label: t('Exports'), v: { taxablePaise: g.zeroRated.taxablePaise, igstPaise: g.zeroRated.igstPaise } },
        { no: '3.1(c)', label: t('Sales without GST (nil rated or exempt)'), v: { taxablePaise: g.nilPaise } }, { no: '3.1(d)', label: t('Purchases on reverse charge'), v: g.reverseCharge },
      ]} />
      {!!g.interState.length && <Lines title={t('Of these, to people without GSTIN in other states')} rows={g.interState.map((s) => ({ no: '3.2', label: t(GST_STATES[s.pos] ?? s.pos), v: { taxablePaise: s.taxablePaise, igstPaise: s.igstPaise } }))} />}
      <Lines title={t('Credit for GST paid on purchases')} taxable={false} rows={[
        { no: '4(A)(3)', label: t('On reverse charge'), v: heads(g.itcReverseCharge) }, { no: '4(A)(5)', label: t('From purchase bills, less goods sent back'), v: heads(g.itcOther) },
        { no: '4(B)(1)', label: t('Not claimed (as ticked on the bill)'), v: heads(g.itcNotClaimed) }, { no: '4(C)', label: t('Net credit'), v: heads(g.itcNet), strong: true },
      ]} />
      <Card title={t('Tax to pay, worked out')}>
        <p className="m-0 text-sm text-muted-foreground">{t('Credit left over from earlier months is on the portal. Type it here to see the cash you need.')}</p>
        <div className="grid grid-cols-3 gap-3">{HEADS.map(([k, l]) => <Field key={k} label={t('{tax} credit left ₹', { tax: l })}><Input inputMode="decimal" value={had[k]} onChange={(e) => setHad({ ...had, [k]: e.target.value })} /></Field>)}</div>
        <DataTable rows={[{ label: t('To pay in cash'), v: pay.cash, strong: true }, { label: t('Credit left for next time'), v: pay.left, strong: false }]} rowKey={(x) => x.label} columns={[
          { key: 'label', label: '', render: (x) => (x.strong ? <b>{x.label}</b> : x.label) }, ...HEADS.map(([k, l]) => ({ key: k, label: l, align: right, render: (x: { v: typeof pay.cash; strong: boolean }) => (x.strong ? <b>{inr(x.v[k], 2)}</b> : inr(x.v[k], 2)) })),
        ]} />
        <p className="m-0 text-base">{t('In all {amount} from the bank, reverse charge included.', { amount: inr(pay.cashPaise, 2) })}</p>
      </Card>
      {(g.exemptInward.interPaise !== 0 || g.exemptInward.intraPaise !== 0) && <Card title={t('Purchases without GST from registered suppliers')}><p className="m-0 text-sm">{t('Other states {inter}, own state {intra} (table 5).', { inter: inr(g.exemptInward.interPaise, 2), intra: inr(g.exemptInward.intraPaise, 2) })}</p></Card>}
      <p className="m-0 text-sm text-muted-foreground">{t('On the portal the sales come from your GSTR-1 and the credit from GSTR-2B. Compare both with these figures before you file, and ask your accountant when they differ.')}</p>
    </>
  );
}
