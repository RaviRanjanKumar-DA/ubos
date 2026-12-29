import { describe, expect, it } from 'vitest';
import { barcodeBars, barRuns, cleanBarcode, eanCheck, isEan13, shopBarcode, shopBarcodeNumber } from './barcodes';
import { counterNumber, drawerPaise, findProducts, gstByRate, isVpa, offPct, posBill, returnValue, settle, shareOff, shelfPrice, takeOffline, upiAddress } from './pos';

describe('barcodes', () => {
  it('knows the check digit', () => {
    expect(eanCheck('590123412345')).toBe('7');
    expect(isEan13('8901030865278')).toBe(eanCheck('890103086527') === '8');
    const c = shopBarcode(42);
    expect(c).toHaveLength(13); expect(isEan13(c)).toBe(true); expect(shopBarcodeNumber(c)).toBe(42); expect(shopBarcodeNumber('5901234123457')).toBeNull();
  });
  it('draws EAN-13 as the standard shows it', () => {
    const b = barcodeBars('5901234123457');
    expect(b).toHaveLength(95);
    expect(b).toBe('10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101');
  });
  it('draws Code 128', () => {
    const b = barcodeBars('Wikipedia');
    expect(b).toHaveLength(11 * 11 + 13); // start, 9 letters, check, stop
    expect(b.startsWith('11010010000')).toBe(true); expect(b.endsWith('1100011101011')).toBe(true);
    // Check sign of "Wikipedia" is 88 in set B
    expect(b.slice(-24, -13)).toBe('11110010010');
    expect(barcodeBars('1234').startsWith('11010011100')).toBe(true);
    expect(barRuns('1101')).toEqual([[0, 2], [3, 1]]);
  });
  it('cleans what is typed', () => { expect(cleanBarcode(' AB-12 ')).toBe('AB-12'); expect(cleanBarcode('a')).toBeNull(); expect(cleanBarcode('two words')).toBeNull(); expect(cleanBarcode('अबक')).toBeNull(); });
});

describe('the bill at the counter', () => {
  const o = { withGst: false, registered: true };
  it('shows prices with GST', () => {
    const p = { mrpPaise: 50_000, offerPaise: 40_000, gstBp: 1800, tiers: [{ minQty: 10, pricePaise: 30_000 }] };
    expect(shelfPrice(p, o)).toBe(47_200); expect(shelfPrice(p, o, 10)).toBe(35_400);
    expect(shelfPrice(p, { withGst: true, registered: true })).toBe(40_000); expect(shelfPrice(p, { withGst: false, registered: false })).toBe(40_000);
  });
  it('comes to exactly the shelf price', () => {
    for (const [unitPaise, qty, gstBp] of [[1000, 100, 1800], [9900, 3, 500], [100, 999, 1200], [33_300, 7, 2800], [50, 4, 1800]]) {
      const b = posBill([{ unitPaise, qty, offPaise: 0, gstBp }], 0, true);
      expect(b.totalPaise).toBe(Math.round((unitPaise * qty) / 100) * 100);
      expect(b.items[0].discountPaise).toBeGreaterThanOrEqual(0); expect(b.items[0].discountPaise).toBeLessThan(qty);
    }
  });
  it('shares a discount on the bill over the lines', () => {
    const lines = [{ unitPaise: 10_000, qty: 2, offPaise: 1000, gstBp: 1800 }, { unitPaise: 5000, qty: 1, offPaise: 0, gstBp: 500 }];
    const share = shareOff(lines, 2401);
    expect(share.reduce((a, b) => a + b)).toBe(2401);
    const b = posBill(lines, 2400, true);
    expect(b.totalPaise).toBe(21_600); expect(b.offPaise).toBe(3400); expect(offPct(b.shelfPaise, b.offPaise)).toBe(13.6);
    expect(gstByRate(b.items, b.lines).map((r) => r.gstBp)).toEqual([500, 1800]);
    expect(posBill(lines, 9_999_999, true).totalPaise).toBe(0);
    expect(posBill(lines, 0, false).totalPaise).toBe(24_000);
  });
  it('gives change from cash only', () => {
    expect(settle(10_000, [{ mode: 'cash', amountPaise: 50_000 }])).toEqual({ paid: [{ mode: 'cash', amountPaise: 10_000 }], changePaise: 40_000, duePaise: 0 });
    expect(settle(10_000, [{ mode: 'upi', amountPaise: 4000 }, { mode: 'cash', amountPaise: 5000 }])).toMatchObject({ changePaise: 0, duePaise: 1000 });
    expect(settle(10_000, [{ mode: 'card', amountPaise: 11_000 }])).toBeNull();
  });
  it('numbers bills without internet', () => {
    expect(takeOffline({ fy: '26-27', next: 8 }, new Date('2027-03-31T18:29:00Z'))).toEqual({ fy: '26-27', n: 8, after: { fy: '26-27', next: 9 } });
    expect(takeOffline({ fy: '26-27', next: 8 }, new Date('2027-03-31T18:31:00Z'))).toMatchObject({ fy: '27-28', n: 1 });
    expect(counterNumber('C1', '26-27', 7)).toBe('C1/26-27/0007');
  });
  it('knows the drawer and what a return is worth', () => {
    expect(drawerPaise({ openingPaise: 1000, cashPaise: 500, cashBackPaise: 200, inPaise: 100, outPaise: 50 })).toBe(1350);
    const l = { taxablePaise: 1000, qty: 3, returnedQty: 0, creditedPaise: 0 };
    expect(returnValue(l, 1)).toBe(333); expect(returnValue({ ...l, returnedQty: 2, creditedPaise: 666 }, 1)).toBe(334);
  });
  it('makes a UPI address and finds products', () => {
    expect(upiAddress({ vpa: 'shop@okaxis', name: 'A & B', amountPaise: 12_050, note: 'Bill 1' })).toBe('upi://pay?pa=shop@okaxis&pn=A%20%26%20B&am=120.50&cu=INR&tn=Bill%201');
    expect(isVpa('shop@okaxis')).toBe(true); expect(isVpa('shop')).toBe(false);
    const list = [{ name: 'Blue pen', code: 'P1', barcode: '111' }, { name: 'Red pen', code: '111x', barcode: null }];
    expect(findProducts(list, '111').exact?.name).toBe('Blue pen'); expect(findProducts(list, 'pen re').rows.map((r) => r.name)).toEqual(['Red pen']);
  });
});
