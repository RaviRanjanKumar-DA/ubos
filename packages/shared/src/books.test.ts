import { describe, expect, it } from 'vitest';
import {
  balancesOf, balanceSheet, carryOver, dayBefore, fyStart, ledger, outBy, postCommission, postCounterCount, postExpense, postInvoice, postNote, postPayment, postPayroll, postPayrollPaid, postPurchase, postRefund, postSupplierPayment, profitLoss, stockPostings, systemAccounts, DEFAULT_MODES,
  type BookMap, type Posting,
} from './books';

const accounts = new Map(systemAccounts().map((a) => [a.code, a])); accounts.set('cat:rent', { code: 'cat:rent', name: 'Rent', group: 'expense', money: false });
const map: BookMap = { mode: (m) => DEFAULT_MODES[m], category: (id) => `cat:${id}`, moved: (k) => (k === 'pay:2' ? 'a:hdfc' : undefined) };
const h = (key: string, day = '2026-05-10') => ({ key, day, ref: key, ws: null });
const v = { taxable: 100000, gst: 18000, round: 0, total: 118000 };

describe('postings', () => {
  const all: Posting[] = [
    postInvoice(h('inv:1'), v), postInvoice(h('inv:2'), { taxable: 99950, gst: 17991, round: 59, total: 118000 }), postNote(h('cn:1'), 'credit', { taxable: 10000, gst: 1800, round: 0, total: 11800 }), postNote(h('dn:1'), 'debit', { taxable: 10000, gst: 1800, round: 0, total: 11800 }),
    postRefund(h('ref:1'), map, 'upi', 11800), postPayment(h('pay:1'), map, 'cash', 50000, true), postPayment(h('pay:3'), map, 'upi', 700, false), postExpense(h('exp:1'), map, 'rent', 'bank', 23600, 3600),
    postPurchase(h('pb:1'), v, { claimable: true, reverse: false }), postPurchase(h('pb:2'), v, { claimable: false, reverse: false }), postPurchase(h('pb:3'), { taxable: 100000, gst: 5000, round: 0, total: 100000 }, { claimable: true, reverse: true }), postPurchase(h('pr:1'), v, { claimable: true, reverse: false }, -1),
    postSupplierPayment(h('sp:1'), map, 'paid', 'cheque', 98000, 2000), postSupplierPayment(h('sp:2'), map, 'refund', 'upi', 500, 0), postPayroll(h('run:1'), { gross: 3000000, dues: 400000, less: 100000, net: 2500000, employer: 390000 }), postPayrollPaid(h('runpaid:1'), map, 2500000), postCounterCount(h('shift:1'), -300), postCommission(h('com:1'), 900),
  ];
  it('always add up to nothing', () => { for (const x of all) expect(outBy(x.lines), x.key).toBe(0); });
  it('a bill: the customer owes, sales and GST rise', () => expect(all[0].lines).toEqual([{ a: 'debtors', p: 118000 }, { a: 'sales', p: -100000 }, { a: 'gst_out', p: -18000 }]));
  it('rounding is an account of its own', () => expect(all[1].lines).toContainEqual({ a: 'rounding', p: -59 }));
  it('GST that cannot be claimed is part of the cost', () => { expect(all[9].lines).toContainEqual({ a: 'purchases', p: 118000 }); expect(all[9].lines.some((l) => l.a === 'gst_in')).toBe(false); });
  it('reverse charge: the supplier gets no GST, the government does', () => expect(all[10].lines).toEqual([{ a: 'purchases', p: 100000 }, { a: 'gst_in', p: 5000 }, { a: 'gst_reverse', p: -5000 }, { a: 'suppliers', p: -100000 }]));
  it('TDS kept back is owed to the government', () => expect(all[12].lines).toEqual([{ a: 'suppliers', p: 100000 }, { a: 'tds_suppliers', p: -2000 }, { a: 'bank', p: -98000 }]));
  it('what the bank statement showed wins over the payment mode', () => expect(postPayment(h('pay:2'), map, 'upi', 100, true).lines[0]).toEqual({ a: 'a:hdfc', p: 100 }));
  it('a payroll that is paid owes nobody', () => expect(balancesOf([all[14], all[15]], null, '2027-01-01').has('salary_due')).toBe(false));
  it('assets equal what is owed plus capital', () => { const b = balancesOf(all, null, '2026-12-31'), s = balanceSheet(b, b, accounts); expect(s.assetsPaise).toBe(s.liabilitiesPaise); expect(s.profitPaise).toBe(profitLoss(b, accounts).profitPaise); });
});

describe('years', () => {
  const list = [postInvoice(h('a', '2026-03-31'), v), postInvoice(h('b', '2026-04-01'), v), postExpense(h('c', '2026-04-05'), map, 'rent', 'cash', 20000, 0)];
  it('starts in April', () => { expect(fyStart('2026-03-31')).toBe('2025-04-01'); expect(fyStart('2026-04-01')).toBe('2026-04-01'); expect(dayBefore('2026-04-01')).toBe('2026-03-31'); });
  it('keeps earlier profit apart', () => {
    const s = balanceSheet(balancesOf(list, null, '2026-06-30'), balancesOf(list, '2026-04-01', '2026-06-30'), accounts), cap = s.liabilities.find((x) => x.group === 'capital')!;
    expect(s.profitPaise).toBe(80000); expect(cap.rows).toContainEqual({ code: 'earlier', name: 'Profit of earlier years', paise: 100000 }); expect(s.assetsPaise).toBe(s.liabilitiesPaise);
  });
  it('a closed year gives the same balance sheet', () => {
    const start = carryOver(balancesOf(list, null, '2026-03-31'), accounts), later = list.filter((x) => x.day > '2026-03-31'), y = balancesOf(later, null, '2026-06-30');
    expect(balanceSheet(balancesOf(later, null, '2026-06-30', start), y, accounts)).toEqual(balanceSheet(balancesOf(list, null, '2026-06-30'), y, accounts));
  });
  it('the ledger runs from the opening balance', () => { const l = ledger(list, 'debtors', '2026-04-01', '2026-04-30'); expect([l.openingPaise, l.closingPaise, l.rows.length, l.rows[0].other]).toEqual([118000, 236000, 1, ['sales', 'gst_out']]); });
  it('the value of the stock moves the profit by the difference', () => {
    const s = stockPostings([{ key: 'y', day: '2026-06-30', ref: '', text: '', paise: 700 }, { key: 'x', day: '2026-04-01', ref: '', text: '', paise: 1000 }]);
    expect(s.map((x) => x.lines[0].p)).toEqual([1000, -300]); expect(profitLoss(balancesOf(s, '2026-04-02', '2026-06-30'), accounts).profitPaise).toBe(-300);
  });
});

describe('money paid by card', () => {
  it('leaves the bank, while a customer’s card payment comes through the gateway', () => {
    expect(postExpense(h('exp:9'), map, 'rent', 'card', 500, 0).lines).toContainEqual({ a: 'bank', p: -500 });
    expect(postPayment(h('pay:9'), map, 'card', 500, true).lines).toContainEqual({ a: 'gateway', p: 500 });
  });
});
