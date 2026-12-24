import { describe, expect, it } from 'vitest';
import { DEFAULT_TALLY_MAPPING as M, expenseLines, guessZohoTaxes, invoiceLines, modeFromZoho, parseTallyResponse, tallyDate, tallyMastersXml, tallyVouchersXml, xml } from './accounting';
import { computeInvoice } from './gst';

const sum = (l: [string, number][]) => l.reduce((s, [, p]) => s + p, 0);

describe('Tally vouchers', () => {
  it('sales voucher lines always balance, within and across states', () => {
    for (const intra of [true, false]) {
      const c = computeInvoice([{ qty: 3, unitPaise: 33333, discountPaise: 1001, gstBp: 1800 }, { qty: 1, unitPaise: 9999, discountPaise: 0, gstBp: 500 }], { intraState: intra, registered: true });
      const lines = invoiceLines(M, { remoteId: 'r', number: 'INV/1', date: new Date(), party: 'A', placeOfSupply: '07', taxable: c.taxablePaise, cgst: c.cgstPaise, sgst: c.sgstPaise, igst: c.igstPaise, roundOff: c.roundOffPaise, total: c.totalPaise });
      expect(sum(lines)).toBe(0);
      expect(lines[0][1]).toBe(-c.totalPaise);
    }
  });
  it('expense lines balance and split GST', () => {
    const l = expenseLines(M, { remoteId: 'e', number: 'E1', date: new Date(), ledger: 'Rent', amount: 11800, gst: 1800, mode: 'cash', narration: null });
    expect(sum(l)).toBe(0);
    expect(l).toEqual([['Rent', -10000], ['Input GST', -1800], ['Cash', 11800]]);
  });
  it('builds escaped XML with debit negative and bill references', () => {
    const x = tallyVouchersXml({ ...M, company: 'A & B' }, {
      invoices: [{ remoteId: 'ubos-inv-1', number: 'INV/26-27/0001', date: new Date('2026-11-24T06:00:00Z'), party: 'Raj <Kumar>', placeOfSupply: '07', taxable: 100000, cgst: 9000, sgst: 9000, igst: 0, roundOff: 0, total: 118000 }],
      receipts: [{ remoteId: 'ubos-pay-1', number: 'RCPT/1', date: new Date('2026-11-24T06:00:00Z'), party: 'Raj <Kumar>', amount: 50000, mode: 'upi', againstInvoice: 'INV/26-27/0001' }],
    });
    expect(x).toContain('<SVCURRENTCOMPANY>A &amp; B</SVCURRENTCOMPANY>');
    expect(x).toContain('<PARTYLEDGERNAME>Raj &lt;Kumar&gt;</PARTYLEDGERNAME>');
    expect(x).toContain('<AMOUNT>-1180.00</AMOUNT>');
    expect(x).toContain('<BILLTYPE>New Ref</BILLTYPE>');
    expect(x).toContain('<BILLTYPE>Agst Ref</BILLTYPE>');
    expect(x).toContain('<DATE>20261124</DATE>');
    expect(x).toContain('<PLACEOFSUPPLY>Delhi</PLACEOFSUPPLY>');
    expect(x).toContain('<LEDGERNAME>Bank</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>No</ISPARTYLEDGER><AMOUNT>-500.00</AMOUNT>');
  });
  it('cancels by remote id', () => {
    const x = tallyVouchersXml(M, { invoices: [{ remoteId: 'ubos-inv-9', number: 'INV/9', date: new Date(), party: 'A', placeOfSupply: '07', taxable: 0, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 0, cancel: true }] });
    expect(x).toContain('REMOTEID="ubos-inv-9" VCHTYPE="Sales" ACTION="Cancel"');
    expect(x).not.toContain('ALLLEDGERENTRIES');
  });
  it('masters: party ledgers always, fixed ledgers only when asked, no duplicates', () => {
    const p = tallyMastersXml(M, [{ ledger: 'Raj (C0001)', gstin: '07AAACB1234C1Z5', stateCode: '07' }]);
    expect(p).toContain('<PARENT>Sundry Debtors</PARENT>');
    expect(p).toContain('<LEDSTATENAME>Delhi</LEDSTATENAME>');
    expect(p).not.toContain('Output CGST');
    const f = tallyMastersXml(M, [], { fixed: true, expenseLedgers: ['Rent'] });
    expect(f.match(/LEDGER NAME="Bank"/g)?.length).toBe(1);
    expect(f).toContain('<GSTDUTYHEAD>Central Tax</GSTDUTYHEAD>');
    expect(f).toContain('LEDGER NAME="Rent"');
  });
  it('reads Tally answers', () => {
    expect(parseTallyResponse('<RESPONSE><CREATED>2</CREATED><ALTERED>1</ALTERED><ERRORS>1</ERRORS><LINEERROR>Ledger \'X\' does not exist!</LINEERROR></RESPONSE>')).toEqual({ created: 2, altered: 1, cancelled: 0, deleted: 0, errors: 1, lineErrors: ["Ledger 'X' does not exist!"] });
  });
  it('dates are IST and text is escaped', () => {
    expect(tallyDate(new Date('2026-03-31T20:00:00Z'))).toBe('20260401');
    expect(xml(`a&"'<>`)).toBe('a&amp;&quot;&apos;&lt;&gt;');
  });
});

describe('Zoho codes', () => {
  it('guesses tax ids per rate', () => {
    expect(guessZohoTaxes([{ tax_id: 'g18', tax_percentage: 18, tax_type: 'tax_group' }, { tax_id: 'i18', tax_percentage: 18, tax_type: 'tax', tax_specific_type: 'igst' }, { tax_id: 'c9', tax_percentage: 9, tax_type: 'tax', tax_specific_type: 'cgst' }]))
      .toEqual({ 1800: { intra: 'g18', inter: 'i18' }, 900: {} });
  });
  it('maps payment modes back', () => {
    expect(['Cash', 'Check', 'Credit Card', 'Bank Transfer', 'UPI', 'Others'].map(modeFromZoho)).toEqual(['cash', 'cheque', 'card', 'bank', 'upi', 'online']);
  });

  it('writes a credit note and its refund against the invoice, and both balance', () => {
    const cn = { remoteId: 'c1', number: 'CN/26-27/0001', against: 'VA/26-27/0001', date: new Date('2026-12-24T06:00:00Z'), party: 'Asha', placeOfSupply: '27', taxable: 250_000, cgst: 22_500, sgst: 22_500, igst: 0, roundOff: 0, total: 295_000 };
    const refund = { remoteId: 'r1', number: 'REF-CN/26-27/0001', date: cn.date, party: 'Asha', amount: 295_000, mode: 'upi', againstInvoice: cn.against };
    const out = tallyVouchersXml(M, { creditNotes: [cn], refunds: [refund] });
    expect(out).toContain('VCHTYPE="Credit Note"');
    expect(out).toContain('<NAME>VA/26-27/0001</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>2950.00</AMOUNT>');
    expect(out).toContain('VCHTYPE="Payment"');
    for (const v of out.split('<VOUCHER ').slice(1)) expect([...v.matchAll(/<ISPARTYLEDGER>\w+<\/ISPARTYLEDGER><AMOUNT>(-?[\d.]+)</g)].reduce((t, x) => t + Math.round(Number(x[1]) * 100), 0)).toBe(0);
  });
});
