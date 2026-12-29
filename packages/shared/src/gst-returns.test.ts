import { describe, expect, it } from 'vitest';
import { buildGstr1, buildGstr3b, documentSeries, earlierPeriods, gstr1File, gstr1Issues, lastPeriod, periodRange, returnDueOn, setOff, tableOf, type SaleDoc, type SaleItem } from './gst-returns';

const item = (taxablePaise: number, gstBp: number, inter = false, hsn: string | null = '9983'): SaleItem => { const tax = (taxablePaise * gstBp) / 10_000; return { hsn, description: 'Work', qty: 1, gstBp, taxablePaise, igstPaise: inter ? tax : 0, cgstPaise: inter ? 0 : tax / 2, sgstPaise: inter ? 0 : tax / 2 }; };
const doc = (o: Partial<SaleDoc>): SaleDoc => ({ id: o.number ?? 'x', kind: 'invoice', number: 'INV/26-27/0001', day: '2026-12-05', gstin: null, name: 'Asha', pos: '27', sellerState: '27', totalPaise: 1_18_000, isExport: false, items: [item(1_00_000, 1800)], ...o });
const B2B = '29AAGCB7383J1Z4', heads = (i: number, c: number, s: number) => ({ igstPaise: i, cgstPaise: c, sgstPaise: s });

describe('periods', () => {
  it('knows months, quarters and due days', () => {
    expect(periodRange('2028-02', false)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange('2027-03', true)).toEqual({ from: '2027-01-01', to: '2027-03-31' });
    expect(lastPeriod('2027-01-15', false)).toBe('2026-12');
    expect(lastPeriod('2027-02-15', true)).toBe('2026-12');
    expect(earlierPeriods('2027-01', false, 3)).toEqual(['2027-01', '2026-12', '2026-11']);
    expect(returnDueOn('gstr1', '2026-12', false, '27')).toBe('2027-01-11');
    expect([returnDueOn('gstr3b', '2026-12', true, '27'), returnDueOn('gstr3b', '2026-12', true, '07'), returnDueOn('iff', '2026-10', true, '27')]).toEqual(['2027-01-22', '2027-01-24', '2026-11-13']);
  });
});

describe('GSTR-1', () => {
  const inter = { pos: '29', items: [item(1_00_00_000, 1800, true)] };
  const large = doc({ ...inter, number: 'INV/26-27/0002', totalPaise: 1_18_00_000 });
  it('puts every bill in its table', () => {
    expect(tableOf(doc({ gstin: B2B }))).toBe('b2b');
    expect(tableOf(large)).toBe('b2cl');
    expect(tableOf(doc({ ...inter, totalPaise: 1_00_000_00 }))).toBe('b2cs'); // exactly one lakh is still small
    expect(tableOf(doc({ totalPaise: 9_00_000_00 }))).toBe('b2cs'); // own state, however large
    expect(tableOf(doc({ kind: 'credit', gstin: B2B }))).toBe('cdnr');
    expect(tableOf(doc({ ...inter, kind: 'credit', totalPaise: 5_000, against: { number: 'a', day: '2026-11-01', totalPaise: 1_18_00_000 } }))).toBe('cdnur');
    expect(tableOf(doc({ isExport: true }))).toBe('exp');
  });
  it('nets small sales with their notes and keeps nil lines apart', () => {
    const g = buildGstr1([doc({ items: [item(1_00_000, 1800), item(50_000, 0)] }), doc({ kind: 'credit', number: 'CN/26-27/0001', items: [item(40_000, 1800)], against: { number: 'INV/26-27/0001', day: '2026-12-05', totalPaise: 1_68_000 } })]);
    expect(g.b2cs).toEqual([{ pos: '27', inter: false, gstBp: 1800, taxablePaise: 60_000, igstPaise: 0, cgstPaise: 5_400, sgstPaise: 5_400 }]);
    expect(g.nil).toEqual({ INTRB2B: 0, INTRAB2B: 0, INTRB2C: 0, INTRAB2C: 50_000 });
    expect(g.hsnB2c.map((h) => [h.gstBp, h.taxablePaise])).toEqual([[0, 50_000], [1800, 60_000]]);
    expect(g.total.taxablePaise).toBe(110_000);
  });
  it('writes the file the portal reads', () => {
    const goods = doc({ gstin: B2B, pos: '29', number: 'INV/26-27/0001', totalPaise: 1_18_000, items: [item(60_000, 1800, true, '9403'), item(40_000, 1800, true)] });
    const f = gstr1File(buildGstr1([goods, large]), { gstin: '27AAPFU0939F1ZV', period: '2026-12', series: documentSeries([{ kind: 'invoice', number: goods.number, cancelled: false }, { kind: 'invoice', number: large.number, cancelled: false }]) }) as Record<string, any>;
    expect(f.fp).toBe('122026');
    expect(f.b2b).toEqual([{ ctin: B2B, inv: [{ inum: 'INV/26-27/0001', idt: '05-12-2026', val: 1180, pos: '29', rchrg: 'N', inv_typ: 'R', itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, iamt: 180, csamt: 0 } }] }] }]);
    expect(f.b2cl[0].inv[0].itms[0].itm_det.iamt).toBe(18_000);
    expect(f.hsn.hsn_b2b.map((h: any) => [h.hsn_sc, h.uqc, h.qty])).toEqual([['9403', 'OTH', 1], ['9983', 'NA', 0]]);
    expect(f.doc_issue.doc_det).toEqual([{ doc_num: 1, docs: [{ num: 1, from: 'INV/26-27/0001', to: 'INV/26-27/0002', totnum: 2, cancel: 0, net_issue: 2 }] }]);
    expect(Object.keys(gstr1File(buildGstr1([goods, large]), { gstin: '27AAPFU0939F1ZV', period: '2026-11', series: [], onlyB2b: true }))).toEqual(['gstin', 'fp', 'version', 'hash', 'b2b']);
  });
  it('leaves out what the monthly facility already sent, but not from HSN', () => {
    const g = buildGstr1([doc({ gstin: B2B })], () => true);
    expect([g.b2b.length, g.hsnB2b.length]).toEqual([0, 1]);
  });
  it('splits number series at a gap and counts cancelled ones', () => {
    const n = (i: number, cancelled = false) => ({ kind: 'invoice' as const, number: `INV/26-27/${String(i).padStart(4, '0')}`, cancelled });
    expect(documentSeries([n(3, true), n(2), n(9), { kind: 'credit', number: 'CN/26-27/0001', cancelled: false }])).toEqual([{ doc: 1, from: 'INV/26-27/0002', to: 'INV/26-27/0003', total: 2, cancelled: 1 }, { doc: 1, from: 'INV/26-27/0009', to: 'INV/26-27/0009', total: 1, cancelled: 0 }, { doc: 5, from: 'CN/26-27/0001', to: 'CN/26-27/0001', total: 1, cancelled: 0 }]);
  });
  it('finds missing and short HSN codes', () => {
    const docs = [doc({ number: 'A', items: [item(1, 1800, false, null)] }), doc({ number: 'B' })];
    expect(Object.keys(gstr1Issues(docs, false))).toEqual(['NO_HSN']);
    expect(gstr1Issues(docs, true).SHORT_HSN).toEqual([{ id: 'B', number: 'B' }]);
  });
});

describe('GSTR-3B', () => {
  it('adds up sales, reverse charge and credit', () => {
    const line = (p: number, bp = 1800) => item(p, bp);
    const g = buildGstr3b([doc({}), doc({ pos: '29', items: [item(50_000, 1800, true)] }), doc({ kind: 'credit', items: [item(20_000, 1800)] })],
      [{ sign: 1, gstin: '27AAPFU0939F1ZV', reverseCharge: false, claimable: true, items: [line(40_000), line(5_000, 0)] }, { sign: -1, gstin: '27AAPFU0939F1ZV', reverseCharge: false, claimable: true, items: [line(10_000)] }, { sign: 1, gstin: null, reverseCharge: true, claimable: true, items: [line(10_000)] }, { sign: 1, gstin: '27AAPFU0939F1ZV', reverseCharge: false, claimable: false, items: [line(20_000)] }], '27');
    expect(g.outward).toEqual({ taxablePaise: 1_30_000, igstPaise: 9_000, cgstPaise: 7_200, sgstPaise: 7_200 });
    expect(g.interState).toEqual([{ pos: '29', taxablePaise: 50_000, igstPaise: 9_000 }]);
    expect([g.reverseCharge.cgstPaise, g.itcReverseCharge.cgstPaise, g.itcOther.cgstPaise, g.itcNotClaimed.cgstPaise, g.itcNet.cgstPaise]).toEqual([900, 900, 4_500, 1_800, 3_600]);
    expect(g.exemptInward).toEqual({ interPaise: 0, intraPaise: 5_000 });
  });
  it('uses the credit in the order of the law', () => {
    expect(setOff(heads(100, 50, 50), heads(150, 50, 0), heads(0, 0, 0))).toEqual({ cash: heads(0, 0, 0), cashPaise: 0, left: heads(0, 0, 0) });
    expect(setOff(heads(100, 0, 50), heads(0, 80, 80), heads(0, 0, 0))).toEqual({ cash: heads(0, 0, 0), cashPaise: 0, left: heads(0, 0, 10) });
    expect(setOff(heads(0, 100, 0), heads(0, 0, 500), heads(0, 9, 9))).toEqual({ cash: heads(0, 109, 9), cashPaise: 118, left: heads(0, 0, 500) });
  });
});
