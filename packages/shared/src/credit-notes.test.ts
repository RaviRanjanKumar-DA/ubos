import { describe, expect, it } from 'vitest';
import { computeCredit, computeDebit, creditNoteLastDay, type CreditLine } from './credit-notes';
import { computeInvoice } from './gst';

const bill = (items: { qty: number; unitPaise: number; gstBp: number }[], intraState = true) => {
  const c = computeInvoice(items.map((i) => ({ ...i, discountPaise: 0 })), { intraState, registered: true });
  return { totalPaise: c.totalPaise, creditedPaise: 0, items: c.lines.map((l, n) => ({ id: `i${n}`, ...l })) };
};
const ok = (r: ReturnType<typeof computeCredit>) => { if (!r.ok) throw new Error(r.code); return r; };

describe('credit notes', () => {
  it('last day is 30 November after the financial year of the invoice', () => {
    expect(creditNoteLastDay('2026-04-01')).toBe('2027-11-30');
    expect(creditNoteLastDay('2027-03-31')).toBe('2027-11-30');
    expect(creditNoteLastDay('2026-03-31')).toBe('2026-11-30');
  });
  it('gives tax back in the same share as the value', () => {
    const r = ok(computeCredit(bill([{ qty: 2, unitPaise: 500_000, gstBp: 1800 }]), [], [{ itemId: 'i0', taxablePaise: 250_000 }], true));
    expect([r.taxablePaise, r.cgstPaise, r.sgstPaise, r.igstPaise, r.totalPaise]).toEqual([250_000, 22_500, 22_500, 0, 295_000]);
  });
  it('uses IGST for another state, and no tax without GST', () => {
    const inv = bill([{ qty: 1, unitPaise: 100_000, gstBp: 1800 }], false);
    expect(ok(computeCredit(inv, [], [{ itemId: 'i0', taxablePaise: 50_000 }], true)).igstPaise).toBe(9_000);
    expect(ok(computeCredit(inv, [], [{ itemId: 'i0', taxablePaise: 50_000 }], false)).totalPaise).toBe(50_000);
  });
  it('many small notes add up to exactly the invoice', () => {
    const inv = bill([{ qty: 3, unitPaise: 33_333, gstBp: 1800 }, { qty: 1, unitPaise: 7_777, gstBp: 500 }]);
    const before: CreditLine[] = [];
    let credited = 0;
    for (const want of [[{ itemId: 'i0', taxablePaise: 11_111 }], [{ itemId: 'i0', taxablePaise: 77_777 }, { itemId: 'i1', taxablePaise: 1 }], [{ itemId: 'i0', taxablePaise: 11_111 }, { itemId: 'i1', taxablePaise: 7_776 }]]) {
      const r = ok(computeCredit({ ...inv, creditedPaise: credited }, before, want, true));
      before.push(...r.lines); credited += r.totalPaise;
    }
    expect(credited).toBe(inv.totalPaise);
  });
  it('refuses more than is left, unknown lines and empty notes', () => {
    const inv = bill([{ qty: 1, unitPaise: 1_000, gstBp: 0 }]);
    expect(computeCredit(inv, [], [{ itemId: 'i0', taxablePaise: 600 }, { itemId: 'i0', taxablePaise: 600 }], true)).toMatchObject({ ok: false, code: 'TOO_MUCH', leftPaise: 1_000 });
    expect(computeCredit(inv, [], [{ itemId: 'x', taxablePaise: 1 }], true)).toMatchObject({ code: 'NOT_ON_INVOICE' });
    expect(computeCredit(inv, [], [{ itemId: 'i0', taxablePaise: 0 }], true)).toMatchObject({ code: 'NOTHING' });
  });
  it('a debit note adds tax at the line rate, and rounds to the rupee', () => {
    const items = [{ id: 'a', gstBp: 1800 }, { id: 'b', gstBp: 500 }];
    expect(computeDebit(items, [{ itemId: 'a', taxablePaise: 100_000 }, { itemId: 'b', taxablePaise: 0 }], { intraState: true, registered: true })).toMatchObject({ ok: true, cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0, totalPaise: 118_000 });
    expect(computeDebit(items, [{ itemId: 'b', taxablePaise: 3_333 }], { intraState: false, registered: true })).toMatchObject({ igstPaise: 167, totalPaise: 3_500 });
    expect(computeDebit(items, [{ itemId: 'x', taxablePaise: 1 }], { intraState: true, registered: true })).toMatchObject({ code: 'NOT_ON_INVOICE' });
    expect(computeDebit(items, [], { intraState: true, registered: true })).toMatchObject({ code: 'NOTHING' });
  });
});
