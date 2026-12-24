import { describe, expect, it } from 'vitest';
import { buyerGap, NAMED_BILL_PAISE, WALK_IN_NAME } from './direct-bills';

const b = { registered: true, name: WALK_IN_NAME, address: null as string | null, gstin: null as string | null, taxablePaise: 10_000 };
describe('buyerGap', () => {
  it('lets a small counter sale go without a name', () => expect(buyerGap(b)).toBeNull());
  it('asks for name and address from ₹50,000 before tax', () => {
    const big = { ...b, taxablePaise: NAMED_BILL_PAISE };
    expect(buyerGap(big)).toMatch(/name and address/);
    expect(buyerGap({ ...big, name: 'Riya' })).toMatch(/name and address/);
    expect(buyerGap({ ...big, address: 'Pune' })).toMatch(/name and address/);
    expect(buyerGap({ ...big, name: 'Riya', address: 'Pune' })).toBeNull();
    expect(buyerGap({ ...big, taxablePaise: NAMED_BILL_PAISE - 1 })).toBeNull();
  });
  it('asks for the address of a business', () => {
    expect(buyerGap({ ...b, gstin: '27AAPFU0939F1ZV' })).toMatch(/address/);
    expect(buyerGap({ ...b, gstin: '27AAPFU0939F1ZV', address: 'Pune' })).toBeNull();
  });
  it('asks nothing of a seller without GST', () => expect(buyerGap({ ...b, registered: false, taxablePaise: 9_000_000 })).toBeNull());
});
