import { describe, expect, it } from 'vitest';
import { addressLines, einvoiceGaps, einvoiceJson, ewayFile, ewayLimitPaise, ewayValidTo, goodsOf, pinIn, readIrnFile, readSignedQr, type TaxDoc, type TaxLine } from './tax-docs';

const line = (o: Partial<TaxLine> = {}): TaxLine => ({ description: 'Desk', hsn: '940330', qty: 2, unitPaise: 50_000, discountPaise: 10_000, gstBp: 1800, taxablePaise: 90_000, igstPaise: 16_200, cgstPaise: 0, sgstPaise: 0, totalPaise: 1_06_200, ...o });
const seller = { gstin: '27AAPFU0939F1ZV', name: 'Batraa', address: '12 MG Road, Pune 411001', place: 'Pune', pincode: '411001', stateCode: '27' };
const buyer = { gstin: '29AAGCB7383J1Z4', name: 'Traders', address: 'Brigade Road', place: 'Bengaluru', pincode: '560001', stateCode: '29' };
const doc = (o: Partial<TaxDoc> = {}): TaxDoc => ({ type: 'INV', number: 'INV/26-27/0001', day: '2026-12-05', seller, buyer, pos: '29', isExport: false, items: [line()], taxablePaise: 90_000, igstPaise: 16_200, cgstPaise: 0, sgstPaise: 0, roundOffPaise: 0, totalPaise: 1_06_200, ...o });
const IRN = 'a'.repeat(64);
const jwt = (data: unknown) => `x.${Buffer.from(JSON.stringify({ iss: 'NIC', data: JSON.stringify(data) })).toString('base64url')}.y`;
const facts = { SellerGstin: seller.gstin, BuyerGstin: buyer.gstin, DocNo: 'INV/26-27/0001', DocTyp: 'INV', DocDt: '05/12/2026', TotInvVal: 1062, Irn: IRN };

describe('addresses', () => {
  it('finds the PIN code and cuts long lines at a word', () => {
    expect([pinIn('12 MG Road, Pune 411 001'), pinIn('Plot 4411001, Pune - 411014, Maharashtra'), pinIn('Pune'), pinIn(null)]).toEqual(['411001', '411014', '', '']);
    const [a, b] = addressLines(`${'word '.repeat(25)}end`);
    expect(a.length <= 100 && a.endsWith('word') && b.endsWith('end')).toBe(true);
  });
});

describe('e-invoice', () => {
  it('names what is missing', () => {
    expect(einvoiceGaps(doc(), { today: '2026-12-10', limited: true })).toEqual([]);
    expect(einvoiceGaps(doc({ buyer: { ...buyer, pincode: '' }, items: [line({ hsn: '9403' })], number: '0/1' }), { today: '2027-02-01', limited: true })).toEqual(['BUYER_ADDRESS', 'HSN', 'NUMBER', 'TOO_OLD']);
    expect(einvoiceGaps(doc(), { today: '2027-02-01', limited: false })).toEqual([]);
  });
  it('writes INV-1', () => {
    const j = einvoiceJson(doc());
    expect(j.DocDtls).toEqual({ Typ: 'INV', No: 'INV/26-27/0001', Dt: '05/12/2026' });
    expect(j.ItemList[0]).toMatchObject({ SlNo: '1', IsServc: 'N', Qty: 2, UnitPrice: 500, TotAmt: 1000, Discount: 100, AssAmt: 900, GstRt: 18, IgstAmt: 162, TotItemVal: 1062 });
    expect(j.BuyerDtls).toMatchObject({ Gstin: buyer.gstin, Pos: '29', Pin: 560001, Stcd: '29' });
    expect(einvoiceJson(doc({ type: 'CRN', against: { number: 'INV/1', day: '2026-11-01' }, items: [line({ qty: null, unitPaise: null, discountPaise: 0 })] }))).toMatchObject({ RefDtls: { PrecDocDtls: [{ InvNo: 'INV/1', InvDt: '01/11/2026' }] }, ItemList: [{ Qty: 1, UnitPrice: 900, TotAmt: 900 }] });
    expect(einvoiceJson(doc({ isExport: true, igstPaise: 0 }))).toMatchObject({ TranDtls: { SupTyp: 'EXPWOP' }, BuyerDtls: { Gstin: 'URP', Pin: 999999, Stcd: '96', Pos: '96' } });
  });
  it('reads the answer of the portal', () => {
    const qr = jwt(facts);
    expect(readIrnFile(JSON.stringify({ Data: [{ AckNo: 112010012345678, AckDt: '2026-12-05 10:00:00', Irn: IRN, SignedQRCode: qr }, { Error: 'x' }] }))).toEqual([{ irn: IRN, ackNo: '112010012345678', ackAt: '2026-12-05 10:00:00', signedQr: qr }]);
    expect(readIrnFile('not json')).toEqual([]);
    expect(readSignedQr(qr)).toEqual({ sellerGstin: seller.gstin, buyerGstin: buyer.gstin, number: 'INV/26-27/0001', type: 'INV', totalPaise: 1_06_200, irn: IRN });
    expect([readSignedQr('rubbish'), readSignedQr(jwt({ ...facts, Irn: 'short' }))]).toEqual([null, null]);
  });
});

describe('e-way bill', () => {
  it('knows limits and validity', () => {
    expect([ewayLimitPaise('27', '27'), ewayLimitPaise('27', '29'), ewayLimitPaise('29', '29')]).toEqual([1_00_000_00, 50_000_00, 50_000_00]);
    expect([ewayValidTo('2026-12-30', 0), ewayValidTo('2026-12-30', 200), ewayValidTo('2026-12-30', 201), ewayValidTo('2026-12-30', 50, true)]).toEqual(['2026-12-31', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(goodsOf([{ hsn: '9983' }, { hsn: null }, { hsn: '9403' }])).toEqual([{ hsn: '9403' }]);
  });
  it('writes the bulk file, goods only', () => {
    const d = doc({ items: [line(), line({ hsn: '998311', taxablePaise: 10_000, igstPaise: 1_800, totalPaise: 11_800 })], taxablePaise: 1_00_000, igstPaise: 18_000, totalPaise: 1_18_000 });
    const base = { doc: d, from: seller, to: buyer, mode: '1' as const, km: 840, vehicleNo: 'MH12AB1234', oversized: false, transporterId: null, transporterName: null, transDocNo: null, transDocDay: null };
    const [b] = ewayFile([base]).billLists;
    expect(b).toMatchObject({ docNo: 'INV/26-27/0001', docDate: '05/12/2026', transType: 1, toGstin: buyer.gstin, totalValue: 900, igstValue: 162, OthValue: 118, totInvValue: 1180, transMode: 1, transDistance: '840', vehicleNo: 'MH12AB1234' });
    expect(b.itemList).toHaveLength(1);
    expect(b.itemList[0]).toMatchObject({ hsnCode: 940330, igstRate: 18, cgstRate: 0 });
    expect(ewayFile([{ ...base, to: { ...buyer, pincode: '570001' } }]).billLists[0].transType).toBe(2);
    expect(ewayFile([{ ...base, from: { ...seller, pincode: '400001' }, to: { ...buyer, pincode: '570001' } }]).billLists[0].transType).toBe(4);
  });
});
