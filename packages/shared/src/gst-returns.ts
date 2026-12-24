import { QRMP_22 } from './business-setup';
import { GST_STATES } from './gst';

/** GSTR-1 and GSTR-3B worked out from what was billed and bought (8.21). Money is whole paise until it goes into the portal's file. */

export interface Tax { taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number }
const KEYS = ['taxablePaise', 'igstPaise', 'cgstPaise', 'sgstPaise'] as const;
export const noTax = (): Tax => ({ taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0 });
const put = (into: Tax, t: Tax, sign = 1) => { for (const k of KEYS) into[k] += sign * t[k]; };
export const taxOf = (t: Tax) => t.igstPaise + t.cgstPaise + t.sgstPaise;

// ---------- Periods ----------

export type ReturnKind = 'gstr1' | 'gstr3b' | 'iff';
const pad = (n: number) => String(n).padStart(2, '0');
const shift = (period: string, months: number) => { const [y, m] = period.split('-').map(Number); const n = y * 12 + m - 1 + months; return `${Math.floor(n / 12)}-${pad((n % 12) + 1)}`; };
export const isQuarterEnd = (period: string) => Number(period.slice(5)) % 3 === 0;
/** A period is named by its last month: "2026-12" is December, or October to December when returns are quarterly. */
export function periodRange(period: string, quarterly: boolean) {
  const [y, m] = period.split('-').map(Number);
  return { from: `${quarterly ? shift(period, -2) : period}-01`, to: `${period}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
}
/** The last period that is already over on this day. */
export function lastPeriod(today: string, quarterly: boolean) {
  let p = shift(today.slice(0, 7), -1);
  while (quarterly && !isQuarterEnd(p)) p = shift(p, -1);
  return p;
}
export const earlierPeriods = (last: string, quarterly: boolean, count: number) => Array.from({ length: count }, (_, i) => shift(last, -i * (quarterly ? 3 : 1)));
/** The usual last day. The government sometimes moves it. */
export function returnDueOn(kind: ReturnKind, period: string, quarterly: boolean, stateCode: string) {
  const day = kind === 'iff' ? 13 : kind === 'gstr1' ? (quarterly ? 13 : 11) : quarterly ? (QRMP_22.has(stateCode) ? 22 : 24) : 20;
  return `${shift(period, 1)}-${pad(day)}`;
}

// ---------- GSTR-1 ----------

/** Inter-state bills to people without a GSTIN above this are listed one by one (₹1 lakh since 1 Aug 2024). */
export const B2CL_PAISE = 1_00_000_00;

export interface SaleItem extends Tax { hsn: string | null; description: string; qty: number; gstBp: number }
export interface SaleDoc {
  id: string; kind: 'invoice' | 'credit' | 'debit'; number: string; day: string; gstin: string | null; name: string; pos: string; sellerState: string; totalPaise: number; isExport: boolean; items: SaleItem[];
  against?: { number: string; day: string; totalPaise: number };
}
export interface RateRow extends Tax { gstBp: number }
export interface DocRow { id: string; kind: SaleDoc['kind']; number: string; day: string; gstin: string | null; name: string; pos: string; totalPaise: number; rates: RateRow[]; against?: SaleDoc['against']; type?: 'B2CL' | 'EXPWP' | 'EXPWOP' }
export interface SmallRow extends RateRow { pos: string; inter: boolean }
export interface HsnRow extends RateRow { hsn: string; description: string; qty: number }
export type NilKind = 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';
export interface Gstr1 { b2b: DocRow[]; b2cl: DocRow[]; exp: DocRow[]; cdnr: DocRow[]; cdnur: DocRow[]; b2cs: SmallRow[]; nil: Record<NilKind, number>; hsnB2b: HsnRow[]; hsnB2c: HsnRow[]; total: Tax }

const isInter = (d: SaleDoc) => d.pos !== d.sellerState;
/** Which table a bill or note belongs to. Small sales to people without a GSTIN are only added up. */
export function tableOf(d: SaleDoc): 'b2b' | 'b2cl' | 'exp' | 'cdnr' | 'cdnur' | 'b2cs' {
  const note = d.kind !== 'invoice';
  if (d.isExport) return note ? 'cdnur' : 'exp';
  if (d.gstin) return note ? 'cdnr' : 'b2b';
  const large = isInter(d) && (d.against?.totalPaise ?? d.totalPaise) > B2CL_PAISE;
  return large ? (note ? 'cdnur' : 'b2cl') : 'b2cs';
}
function byRate(items: SaleItem[]): RateRow[] {
  const m = new Map<number, RateRow>();
  for (const i of items) { const r = m.get(i.gstBp) ?? { gstBp: i.gstBp, ...noTax() }; put(r, i); m.set(i.gstBp, r); }
  return [...m.values()].sort((a, b) => a.gstBp - b.gstBp);
}

/** `sent` = bills already reported through the optional monthly facility (IFF); they stay in the HSN table. */
export function buildGstr1(docs: SaleDoc[], sent: (d: SaleDoc) => boolean = () => false): Gstr1 {
  const out: Gstr1 = { b2b: [], b2cl: [], exp: [], cdnr: [], cdnur: [], b2cs: [], nil: { INTRB2B: 0, INTRAB2B: 0, INTRB2C: 0, INTRAB2C: 0 }, hsnB2b: [], hsnB2c: [], total: noTax() };
  const small = new Map<string, SmallRow>(), hsn = { b2b: new Map<string, HsnRow>(), b2c: new Map<string, HsnRow>() };
  for (const d of docs) {
    const sign = d.kind === 'credit' ? -1 : 1, table = tableOf(d), inter = isInter(d);
    const taxed = d.isExport ? d.items : d.items.filter((i) => i.gstBp > 0);
    if (table === 'b2cs') {
      for (const r of byRate(taxed)) {
        const key = `${d.pos}|${r.gstBp}`, row = small.get(key) ?? { pos: d.pos, inter, gstBp: r.gstBp, ...noTax() };
        put(row, r, sign); small.set(key, row);
      }
    } else if (taxed.length && !((table === 'b2b' || table === 'cdnr') && sent(d))) {
      const withTax = d.items.some((i) => i.igstPaise > 0);
      out[table].push({ id: d.id, kind: d.kind, number: d.number, day: d.day, gstin: d.gstin, name: d.name, pos: d.pos, totalPaise: d.totalPaise, rates: byRate(taxed), against: d.against, type: d.isExport ? (withTax ? 'EXPWP' : 'EXPWOP') : table === 'cdnur' ? 'B2CL' : undefined });
    }
    if (!d.isExport) for (const i of d.items) if (!i.gstBp) out.nil[`${inter ? 'INTR' : 'INTRA'}${d.gstin ? 'B2B' : 'B2C'}`] += sign * i.taxablePaise;
    const side = d.gstin && !d.isExport ? hsn.b2b : hsn.b2c;
    for (const i of d.items) {
      const code = i.hsn ?? '', key = `${code}|${i.gstBp}`, row = side.get(key) ?? { hsn: code, description: i.description, qty: 0, gstBp: i.gstBp, ...noTax() };
      put(row, i, sign); row.qty += sign * i.qty; side.set(key, row);
      put(out.total, i, sign);
    }
  }
  const order = (a: HsnRow, b: HsnRow) => a.hsn.localeCompare(b.hsn) || a.gstBp - b.gstBp;
  out.b2cs = [...small.values()].filter((r) => KEYS.some((k) => r[k])).sort((a, b) => a.pos.localeCompare(b.pos) || a.gstBp - b.gstBp);
  out.hsnB2b = [...hsn.b2b.values()].sort(order); out.hsnB2c = [...hsn.b2c.values()].sort(order);
  return out;
}

/** Table 13: runs of numbers without a gap, per series, with how many of them were cancelled. */
export interface Series { doc: 1 | 4 | 5; from: string; to: string; total: number; cancelled: number }
export function documentSeries(docs: { kind: SaleDoc['kind']; number: string; cancelled: boolean }[]): Series[] {
  const parts = docs.map((d) => { const [, series, n] = /^(.*?)(\d+)$/.exec(d.number) ?? [null, d.number, '0']; return { ...d, series: series!, n: Number(n), doc: (d.kind === 'invoice' ? 1 : d.kind === 'debit' ? 4 : 5) as Series['doc'] }; })
    .sort((a, b) => a.doc - b.doc || a.series.localeCompare(b.series) || a.n - b.n);
  const out: Series[] = [];
  let last: (typeof parts)[number] | null = null;
  for (const p of parts) {
    if (last && last.doc === p.doc && last.series === p.series && p.n === last.n + 1) { const s = out[out.length - 1]; s.to = p.number; s.total++; if (p.cancelled) s.cancelled++; }
    else out.push({ doc: p.doc, from: p.number, to: p.number, total: 1, cancelled: p.cancelled ? 1 : 0 });
    last = p;
  }
  return out;
}

const rs = (paise: number) => Math.round(paise) / 100;
const ddmmyyyy = (day: string) => day.split('-').reverse().join('-');
const amounts = (r: RateRow, inter: boolean) => ({ rt: r.gstBp / 100, txval: rs(r.taxablePaise), ...(inter ? { iamt: rs(r.igstPaise) } : { camt: rs(r.cgstPaise), samt: rs(r.sgstPaise) }), csamt: 0 });
const itemsOf = (d: DocRow, inter: boolean) => d.rates.map((r, i) => ({ num: i + 1, itm_det: amounts(r, inter) }));
function group<T extends DocRow, R>(rows: T[], key: (r: T) => string, make: (key: string, rows: T[]) => R): R[] {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m].map(([k, list]) => make(k, list));
}

/** The file for GST portal → Returns → GSTR-1 → Prepare offline → Upload. The optional monthly facility takes only bills and notes to GSTINs. */
export function gstr1File(g: Gstr1, o: { gstin: string; period: string; series: Series[]; onlyB2b?: boolean }) {
  const [y, m] = o.period.split('-'), state = o.gstin.slice(0, 2);
  const inv = (d: DocRow) => ({ inum: d.number, idt: ddmmyyyy(d.day), val: rs(d.totalPaise) });
  const note = (d: DocRow) => ({ ntty: d.kind === 'credit' ? 'C' : 'D', nt_num: d.number, nt_dt: ddmmyyyy(d.day), val: rs(d.totalPaise) });
  const hsn = (rows: HsnRow[]) => rows.filter((r) => r.hsn).map((r, i) => {
    const service = r.hsn.startsWith('99');
    return { num: i + 1, hsn_sc: r.hsn, desc: r.description.slice(0, 30), uqc: service ? 'NA' : 'OTH', qty: service ? 0 : r.qty, rt: r.gstBp / 100, txval: rs(r.taxablePaise), iamt: rs(r.igstPaise), camt: rs(r.cgstPaise), samt: rs(r.sgstPaise), csamt: 0 };
  });
  const file: Record<string, unknown> = { gstin: o.gstin, fp: `${m}${y}`, version: 'GST3.1.6', hash: 'hash' };
  const add = (key: string, list: unknown[]) => { if (list.length) file[key] = list; };
  add('b2b', group(g.b2b, (d) => d.gstin!, (ctin, rows) => ({ ctin, inv: rows.map((d) => ({ ...inv(d), pos: d.pos, rchrg: 'N', inv_typ: 'R', itms: itemsOf(d, d.pos !== state) })) })));
  add('cdnr', group(g.cdnr, (d) => d.gstin!, (ctin, rows) => ({ ctin, nt: rows.map((d) => ({ ...note(d), pos: d.pos, rchrg: 'N', inv_typ: 'R', itms: itemsOf(d, d.pos !== state) })) })));
  if (o.onlyB2b) return file;
  add('b2cl', group(g.b2cl, (d) => d.pos, (pos, rows) => ({ pos, inv: rows.map((d) => ({ ...inv(d), itms: itemsOf(d, true) })) })));
  add('b2cs', g.b2cs.map((r) => ({ sply_ty: r.inter ? 'INTER' : 'INTRA', pos: r.pos, typ: 'OE', ...amounts(r, r.inter) })));
  add('exp', group(g.exp, (d) => (d.type === 'EXPWP' ? 'WPAY' : 'WOPAY'), (exp_typ, rows) => ({ exp_typ, inv: rows.map((d) => ({ ...inv(d), itms: d.rates.map((r) => ({ rt: r.gstBp / 100, txval: rs(r.taxablePaise), iamt: rs(r.igstPaise), csamt: 0 })) })) })));
  add('cdnur', g.cdnur.map((d) => ({ typ: d.type, ...note(d), ...(d.type === 'B2CL' ? { pos: d.pos } : {}), itms: itemsOf(d, true) })));
  const nil = (Object.entries(g.nil) as [NilKind, number][]).filter(([, v]) => v).map(([sply_ty, v]) => ({ sply_ty, nil_amt: rs(v), expt_amt: 0, ngsup_amt: 0 }));
  if (nil.length) file.nil = { inv: nil };
  file.hsn = { hsn_b2b: hsn(g.hsnB2b), hsn_b2c: hsn(g.hsnB2c) };
  const docs = ([1, 4, 5] as const).map((doc) => ({ doc_num: doc, docs: o.series.filter((s) => s.doc === doc).map((s, i) => ({ num: i + 1, from: s.from, to: s.to, totnum: s.total, cancel: s.cancelled, net_issue: s.total - s.cancelled })) })).filter((d) => d.docs.length);
  if (docs.length) file.doc_issue = { doc_det: docs };
  return file;
}

/** What has to be put right before the return can be filed. */
export type GstIssue = 'NO_HSN' | 'SHORT_HSN' | 'EXPORT' | 'LONG_NUMBER';
export function gstr1Issues(docs: SaleDoc[], aboveFiveCrore: boolean): Partial<Record<GstIssue, { id: string; number: string }[]>> {
  const min = aboveFiveCrore ? 6 : 4, out: Partial<Record<GstIssue, { id: string; number: string }[]>> = {};
  const note = (k: GstIssue, d: SaleDoc) => { (out[k] ??= []).push({ id: d.id, number: d.number }); };
  for (const d of docs) {
    if (d.items.some((i) => !i.hsn)) note('NO_HSN', d);
    else if (d.items.some((i) => i.hsn!.length < min)) note('SHORT_HSN', d);
    if (d.isExport && d.kind === 'invoice') note('EXPORT', d);
    if (d.number.length > 16) note('LONG_NUMBER', d);
  }
  return out;
}

// ---------- GSTR-3B ----------

export interface Inward { sign: 1 | -1; gstin: string | null; reverseCharge: boolean; claimable: boolean; items: (Tax & { gstBp: number })[] }
export interface Gstr3b {
  outward: Tax; zeroRated: Tax; nilPaise: number; reverseCharge: Tax; interState: { pos: string; taxablePaise: number; igstPaise: number }[];
  itcReverseCharge: Tax; itcOther: Tax; itcNotClaimed: Tax; itcNet: Tax; exemptInward: { interPaise: number; intraPaise: number };
}
export function buildGstr3b(sales: SaleDoc[], bought: Inward[], stateCode: string): Gstr3b {
  const out: Gstr3b = { outward: noTax(), zeroRated: noTax(), nilPaise: 0, reverseCharge: noTax(), interState: [], itcReverseCharge: noTax(), itcOther: noTax(), itcNotClaimed: noTax(), itcNet: noTax(), exemptInward: { interPaise: 0, intraPaise: 0 } };
  const states = new Map<string, { pos: string; taxablePaise: number; igstPaise: number }>();
  for (const d of sales) {
    const sign = d.kind === 'credit' ? -1 : 1;
    for (const i of d.items) {
      if (d.isExport) put(out.zeroRated, i, sign);
      else if (!i.gstBp) out.nilPaise += sign * i.taxablePaise;
      else {
        put(out.outward, i, sign);
        if (!d.gstin && isInter(d)) { const s = states.get(d.pos) ?? { pos: d.pos, taxablePaise: 0, igstPaise: 0 }; s.taxablePaise += sign * i.taxablePaise; s.igstPaise += sign * i.igstPaise; states.set(d.pos, s); }
      }
    }
  }
  out.interState = [...states.values()].filter((s) => s.taxablePaise || s.igstPaise).sort((a, b) => a.pos.localeCompare(b.pos));
  for (const b of bought) for (const i of b.items) {
    if (b.reverseCharge) put(out.reverseCharge, i, b.sign);
    if (taxOf(i)) { put(b.reverseCharge ? out.itcReverseCharge : out.itcOther, i, b.sign); if (!b.claimable) put(out.itcNotClaimed, i, b.sign); }
    else if (!i.gstBp && b.gstin) out.exemptInward[b.gstin.slice(0, 2) === stateCode ? 'intraPaise' : 'interPaise'] += b.sign * i.taxablePaise;
  }
  put(out.itcNet, out.itcReverseCharge); put(out.itcNet, out.itcOther); put(out.itcNet, out.itcNotClaimed, -1);
  return out;
}

export interface Heads { igstPaise: number; cgstPaise: number; sgstPaise: number }
/**
 * How the credit pays the tax: IGST credit goes first (to IGST, then to CGST and SGST), CGST credit pays CGST then IGST,
 * SGST credit pays SGST then IGST, and CGST and SGST never pay each other. Reverse-charge tax is always paid in cash.
 */
export function setOff(tax: Heads, credit: Heads, reverseCharge: Heads) {
  const due = { i: Math.max(0, tax.igstPaise), c: Math.max(0, tax.cgstPaise), s: Math.max(0, tax.sgstPaise) };
  const has = { i: Math.max(0, credit.igstPaise), c: Math.max(0, credit.cgstPaise), s: Math.max(0, credit.sgstPaise) };
  const pay = (from: 'i' | 'c' | 's', to: 'i' | 'c' | 's', most = Infinity) => { const n = Math.min(has[from], due[to], most); has[from] -= n; due[to] -= n; };
  pay('i', 'i');
  pay('i', 'c', Math.max(0, due.c - has.c)); pay('i', 's', Math.max(0, due.s - has.s)); // first where their own credit is short
  pay('i', 'c'); pay('i', 's');
  pay('c', 'c'); pay('s', 's'); pay('c', 'i'); pay('s', 'i');
  const cash = { igstPaise: due.i + Math.max(0, reverseCharge.igstPaise), cgstPaise: due.c + Math.max(0, reverseCharge.cgstPaise), sgstPaise: due.s + Math.max(0, reverseCharge.sgstPaise) };
  return { cash, cashPaise: cash.igstPaise + cash.cgstPaise + cash.sgstPaise, left: { igstPaise: has.i, cgstPaise: has.c, sgstPaise: has.s } };
}

// ---------- Lists for the accountant ----------

const place = (pos: string) => `${pos}-${GST_STATES[pos] ?? ''}`;
const TABLES = { b2b: 'B2B', b2cl: 'B2C large', exp: 'Export', cdnr: 'Notes, registered', cdnur: 'Notes, unregistered' } as const;
export function gstr1Rows(g: Gstr1, series: Series[]): (string | number | null)[][] {
  const t = (r: Tax) => [rs(r.taxablePaise), rs(r.igstPaise), rs(r.cgstPaise), rs(r.sgstPaise)];
  const rows: (string | number | null)[][] = [['Table', 'Number', 'Date', 'GSTIN', 'Name', 'Place of supply', 'Document total', 'GST %', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Against invoice']];
  for (const k of ['b2b', 'b2cl', 'exp', 'cdnr', 'cdnur'] as const) for (const d of g[k]) for (const r of d.rates)
    rows.push([d.kind === 'invoice' ? TABLES[k] : `${TABLES[k]} (${d.kind})`, d.number, d.day, d.gstin, d.name, place(d.pos), rs(d.totalPaise), r.gstBp / 100, ...t(r), d.against?.number ?? null]);
  for (const r of g.b2cs) rows.push(['B2C small', null, null, null, null, place(r.pos), null, r.gstBp / 100, ...t(r), null]);
  for (const [k, v] of Object.entries(g.nil)) if (v) rows.push([`Nil rated ${k}`, null, null, null, null, null, null, 0, rs(v), 0, 0, 0, null]);
  rows.push([], ['HSN', 'HSN / SAC', 'Description', 'Quantity', null, null, null, 'GST %', 'Taxable value', 'IGST', 'CGST', 'SGST']);
  for (const [name, list] of [['HSN B2B', g.hsnB2b], ['HSN B2C', g.hsnB2c]] as const) for (const r of list) rows.push([name, r.hsn || 'missing', r.description, r.qty, null, null, null, r.gstBp / 100, ...t(r)]);
  rows.push([], ['Documents', 'From', 'To', 'Total', 'Cancelled', 'Net issued']);
  for (const s of series) rows.push([s.doc === 1 ? 'Invoices' : s.doc === 4 ? 'Debit notes' : 'Credit notes', s.from, s.to, s.total, s.cancelled, s.total - s.cancelled]);
  return rows;
}
export function gstr3bRows(g: Gstr3b): (string | number | null)[][] {
  const row = (table: string, name: string, t: Tax, taxable = true) => [table, name, taxable ? rs(t.taxablePaise) : null, rs(t.igstPaise), rs(t.cgstPaise), rs(t.sgstPaise)];
  return [
    ['Table', 'What', 'Taxable value', 'IGST', 'CGST', 'SGST'],
    row('3.1(a)', 'Taxable sales', g.outward), row('3.1(b)', 'Zero-rated sales (exports)', g.zeroRated), ['3.1(c)', 'Nil rated and exempt sales', rs(g.nilPaise), null, null, null], row('3.1(d)', 'Purchases on reverse charge', g.reverseCharge),
    ...g.interState.map((s) => ['3.2', `To people without GSTIN, ${place(s.pos)}`, rs(s.taxablePaise), rs(s.igstPaise), null, null]),
    row('4(A)(3)', 'Credit on reverse charge', g.itcReverseCharge, false), row('4(A)(5)', 'All other credit', g.itcOther, false), row('4(B)(1)', 'Credit not allowed', g.itcNotClaimed, false), row('4(C)', 'Net credit', g.itcNet, false),
    ['5', 'Exempt and nil rated purchases, other states', rs(g.exemptInward.interPaise), null, null, null], ['5', 'Exempt and nil rated purchases, own state', rs(g.exemptInward.intraPaise), null, null, null],
  ];
}
