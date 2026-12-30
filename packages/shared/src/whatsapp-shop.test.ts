import { describe, expect, it } from 'vitest';
import { catalogueCsv, feedGap, paidTransaction, payGap, payLines, payMessage, readCart, withGst, type BillLine, type PayAsk } from './whatsapp-shop';

const product = { id: 'p1', name: 'Red "Silk" Saree, 6m', description: '<b>Soft</b>\n silk', category: 'Sarees', pricePaise: 105000, showInGallery: true, photoType: 'image/jpeg' };
const line = (o: Partial<BillLine> = {}): BillLine => ({ name: 'Saree', qty: 2, unitPaise: 50000, discountPaise: 0, taxablePaise: 100000, taxPaise: 5000, ...o });
const ask: PayAsk = {
  referenceId: 'INV-1-abc', config: 'razor', duePaise: 105000, billName: 'Invoice INV/26-27/0001', lines: [line()], expiresAt: new Date(Date.now() + 86_400_000), text: 'Please pay', goods: 'india',
  seller: { name: 'Shree Sarees', line1: '1 MG Road, Indore', line2: '', pincode: '452001' }, buyer: { name: 'Asha', city: 'Pune', state: 'Maharashtra', line1: '4 FC Road', line2: '', pincode: '411004' },
};

describe('product list for Meta', () => {
  it('adds GST only for a registered seller', () => { expect(withGst(100000, 500, true)).toBe(105000); expect(withGst(100000, 500, false)).toBe(100000); });
  it('says why a product is left out', () => {
    expect(feedGap(product)).toBeNull();
    expect(feedGap({ ...product, showInGallery: false })).toBe('hidden');
    expect(feedGap({ ...product, photoType: null })).toBe('no_photo');
    expect(feedGap({ ...product, photoType: 'image/webp' })).toBe('photo_kind');
    expect(feedGap({ ...product, pricePaise: 0 })).toBe('no_price');
  });
  it('writes a file with quotes kept safe', () => {
    const csv = catalogueCsv([product, { ...product, id: 'p2', photoType: null }], { brand: 'Shree', goods: 'india', pageUrl: 'https://x.in/g', photoUrl: (id) => `https://a.in/${id}` }).trim().split('\n');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toBe('p1,"Red ""Silk"" Saree, 6m",Soft silk,in stock,new,1050.00 INR,https://x.in/g,https://a.in/p1,Shree,Sarees,IN,DEFAULT');
    expect(catalogueCsv([{ ...product, description: null }], { brand: 'Shree', goods: 'service', pageUrl: 'u', photoUrl: () => 'v' })).toContain(',COUNTRY_ORIGIN_EXEMPT');
  });
});

describe('cart', () => {
  it('reads lines, joins the same product and drops nonsense', () => {
    expect(readCart({ product_items: [{ product_retailer_id: 'a', quantity: '2', item_price: 10.5 }, { product_retailer_id: 'a', quantity: 1 }, { product_retailer_id: 'b', quantity: -1 }, { quantity: 1 }, null] })).toEqual([{ retailerId: 'a', qty: 3, askedPaise: 1050 }]);
    expect(readCart(null)).toEqual([]);
    expect(readCart({ product_items: 'x' })).toEqual([]);
  });
});

describe('payment message', () => {
  const adds = (m: ReturnType<typeof payMessage>) => {
    const p = m.action.parameters, o = p.order;
    expect(o.items.reduce((n, i) => n + i.amount.value * i.quantity, 0)).toBe(o.subtotal.value);
    expect(o.subtotal.value + o.tax.value).toBe(p.total_amount.value);
  };
  it('always adds up to the money asked for', () => {
    adds(payMessage(ask));
    adds(payMessage({ ...ask, duePaise: 40000 }));
    adds(payMessage({ ...ask, lines: [line({ discountPaise: 333, taxablePaise: 99667, taxPaise: 4983 })], duePaise: 104650 }));
  });
  it('lists the products, or one line when part is paid', () => {
    expect(payLines([line()], 105000, 'Bill').lines).toEqual([{ name: 'Saree', qty: 2, paise: 50000 }]);
    expect(payLines([line()], 5000, 'Bill')).toEqual({ lines: [{ name: 'Bill', qty: 1, paise: 5000 }], subtotalPaise: 5000, taxPaise: 0 });
    expect(payLines([line({ discountPaise: 1, taxablePaise: 99999, taxPaise: 5000 })], 104999, 'Bill').lines[0]).toEqual({ name: '2 × Saree', qty: 1, paise: 99999 });
  });
  it('tells where goods go, and needs a PIN code for it', () => {
    expect(payMessage(ask).action.parameters.beneficiaries?.[0]).toMatchObject({ postal_code: '411004', country: 'India' });
    expect(payMessage({ ...ask, goods: 'service' }).action.parameters).not.toHaveProperty('beneficiaries');
    expect(payGap(ask)).toBeNull();
    expect(payGap({ ...ask, buyer: { ...ask.buyer, pincode: '' } })).toBe('address');
    expect(payGap({ ...ask, goods: 'service', buyer: { ...ask.buyer, pincode: '' } })).toBeNull();
    expect(payGap({ ...ask, goods: 'other' })).toBe('origin');
  });
});

describe('answer about a payment', () => {
  const want = { referenceId: 'r1', amountPaise: 105000 };
  const paid = { reference_id: 'r1', status: 'captured', currency: 'INR', total_amount: { value: 105000, offset: 100 }, transactions: [{ id: 'old', status: 'pending' }, { id: 'pay_1', status: 'success', updated_timestamp: 1700000000 }] };
  it('believes only the right request and amount', () => {
    expect(paidTransaction(paid, want)).toEqual({ state: 'paid', id: 'pay_1', at: new Date(1_700_000_000_000) });
    expect(paidTransaction({ ...paid, total_amount: { value: 100, offset: 100 } }, want).state).toBe('odd');
    expect(paidTransaction({ ...paid, reference_id: 'r2' }, want).state).toBe('odd');
    expect(paidTransaction({ ...paid, status: 'pending' }, want).state).toBe('open');
    expect(paidTransaction({ ...paid, status: 'failed', transactions: [] }, want).state).toBe('failed');
    expect(paidTransaction(null, want).state).toBe('odd');
  });
});
