import Link from 'next/link';
import type { DocRow, HsnRow, NilKind, Tax } from '@ubos/shared';
import { GST_STATES, taxOf } from '@ubos/shared';
import { Card, DataTable, Stat, StatRow } from '@/components/ui';
import { dayText } from '@/lib/business';
import type { GstReport } from '@/lib/gst-returns';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';

const SHOWN = 200;
const NIL: Record<NilKind, string> = { INTRB2B: 'Other states, to companies', INTRAB2B: 'Own state, to companies', INTRB2C: 'Other states, to people without GSTIN', INTRAB2C: 'Own state, to people without GSTIN' };
const DOCS = { 1: 'Invoices', 4: 'Debit notes', 5: 'Credit notes' } as const;
const state = (pos: string) => t(GST_STATES[pos] ?? pos);
const pct = (bp: number) => `${bp / 100}%`;
const right = 'right' as const;
const taxColumns = <R extends Tax>() => [
  { key: 'taxable', label: t('Taxable value'), align: right, render: (r: R) => inr(r.taxablePaise, 2) },
  { key: 'igst', label: 'IGST', align: right, render: (r: R) => inr(r.igstPaise, 2) }, { key: 'cgst', label: 'CGST', align: right, render: (r: R) => inr(r.cgstPaise, 2) }, { key: 'sgst', label: 'SGST', align: right, render: (r: R) => inr(r.sgstPaise, 2) },
];

/** Bills or notes one by one, a line per GST rate. */
function Documents({ title, rows }: { title: string; rows: DocRow[] }) {
  if (!rows.length) return null;
  const flat = rows.slice(0, SHOWN).flatMap((d) => d.rates.map((r) => ({ d, ...r })));
  return (
    <Card title={`${title} (${rows.length})`}>
      <DataTable rows={flat} rowKey={(r) => `${r.d.number}-${r.gstBp}`} columns={[
        { key: 'number', label: t('Number'), render: (r) => <><Link href={`/app/invoices/${r.d.id}`}>{r.d.number}</Link>{r.d.kind !== 'invoice' && <div className="text-xs text-muted-foreground">{t(r.d.kind === 'credit' ? 'Credit note' : 'Debit note')} · {r.d.against?.number}</div>}</> },
        { key: 'day', label: t('Date'), render: (r) => dayText(r.d.day) },
        { key: 'name', label: t('Customer'), render: (r) => <>{r.d.name}<div className="text-xs text-muted-foreground">{r.d.gstin ?? state(r.d.pos)}</div></> },
        { key: 'rate', label: 'GST', align: right, render: (r) => pct(r.gstBp) }, ...taxColumns<(typeof flat)[number]>(),
      ]} />
      {rows.length > SHOWN && <p className="m-0 text-sm text-muted-foreground">{t('The first {n} are shown. All of them are in the downloads.', { n: SHOWN })}</p>}
    </Card>
  );
}
const Hsn = ({ title, rows }: { title: string; rows: HsnRow[] }) => !rows.length ? null : (
  <Card title={title}><DataTable rows={rows} rowKey={(r) => `${r.hsn}-${r.gstBp}`} columns={[
    { key: 'hsn', label: 'HSN / SAC', render: (r) => <>{r.hsn || <span className="text-bad">{t('Missing')}</span>}<div className="text-xs text-muted-foreground">{r.description}</div></> },
    { key: 'qty', label: t('Qty'), align: right, render: (r) => (r.hsn.startsWith('99') ? '—' : r.qty) }, { key: 'rate', label: 'GST', align: right, render: (r) => pct(r.gstBp) }, ...taxColumns<HsnRow>(),
  ]} /></Card>
);

/** GSTR-1, in the order of the tables on the portal. */
export function Gstr1View({ r }: { r: GstReport }) {
  const g = r.gstr1, nil = (Object.entries(g.nil) as [NilKind, number][]).filter(([, v]) => v);
  if (r.iff) return g.b2b.length + g.cdnr.length ? <><Documents title={t('Bills to companies with a GSTIN')} rows={g.b2b} /><Documents title={t('Credit and debit notes, with GSTIN')} rows={g.cdnr} /></> : <Card><p className="m-0 text-sm">{t('No bills to companies in this month.')}</p></Card>;
  return (
    <>
      <StatRow>
        <Stat label={t('Sales before GST')} value={inr(g.total.taxablePaise)} /><Stat label={t('GST on sales')} value={inr(taxOf(g.total))} />
        <Stat label={t('Bills to companies')} value={g.b2b.length} /><Stat label={t('Credit and debit notes')} value={g.cdnr.length + g.cdnur.length} note={t('Small ones are taken off the small sales.')} />
      </StatRow>
      <Documents title={t('Bills to companies with a GSTIN')} rows={g.b2b} />
      <Documents title={t('Large bills to other states, without GSTIN')} rows={g.b2cl} />
      <Documents title={t('Exports')} rows={g.exp} />
      {!!g.b2cs.length && <Card title={t('Small sales without GSTIN, added up')}><DataTable rows={g.b2cs} rowKey={(x) => `${x.pos}-${x.gstBp}`} columns={[{ key: 'pos', label: t('State'), render: (x) => state(x.pos) }, { key: 'rate', label: 'GST', align: right, render: (x) => pct(x.gstBp) }, ...taxColumns<(typeof g.b2cs)[number]>()]} /></Card>}
      <Documents title={t('Credit and debit notes, with GSTIN')} rows={g.cdnr} />
      <Documents title={t('Credit and debit notes, without GSTIN')} rows={g.cdnur} />
      {!!nil.length && <Card title={t('Sales without GST (nil rated or exempt)')}><DataTable rows={nil} rowKey={([k]) => k} columns={[{ key: 'k', label: t('Sold to'), render: ([k]) => t(NIL[k]) }, { key: 'v', label: t('Value'), align: right, render: ([, v]) => inr(v, 2) }]} /></Card>}
      <Hsn title={t('By HSN: sold to companies')} rows={g.hsnB2b} />
      <Hsn title={t('By HSN: sold to people without GSTIN')} rows={g.hsnB2c} />
      <Card title={t('Numbers used')}><DataTable rows={r.series} rowKey={(s) => s.from} empty={t('No bills in this period.')} columns={[
        { key: 'doc', label: t('Type'), render: (s) => t(DOCS[s.doc]) }, { key: 'from', label: t('First number'), render: (s) => s.from }, { key: 'to', label: t('Last number'), render: (s) => s.to },
        { key: 'total', label: t('Total'), align: right, render: (s) => s.total }, { key: 'cancelled', label: t('Cancelled'), align: right, render: (s) => s.cancelled },
      ]} /></Card>
    </>
  );
}
