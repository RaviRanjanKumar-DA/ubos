// Slice 8.18: a bill for somebody who was never a lead (a shop sale, a repeat buyer).

/** Printed when nobody typed a name. */
export const WALK_IN_NAME = 'Walk-in customer';
/** From this taxable value a bill to a buyer without a GSTIN must show their name and address (CGST Rule 46(e)). */
export const NAMED_BILL_PAISE = 50_000_00;

/** What a direct bill still needs before it can get its number, or null. Only a GST-registered seller is bound by it. */
export function buyerGap(b: { registered: boolean; name: string; address: string | null; gstin: string | null; taxablePaise: number }): string | null {
  if (!b.registered) return null;
  const address = !!b.address?.trim();
  if (b.gstin) return address ? null : 'A bill with a GSTIN needs the customer’s address';
  if (b.taxablePaise < NAMED_BILL_PAISE) return null;
  return address && b.name.trim() && b.name !== WALK_IN_NAME ? null : 'A bill of ₹50,000 or more needs the customer’s name and address';
}
