import { computeInvoice } from './gst';

/** GST credit and debit notes (8.2), shared by the API, the web app and tests. Money is whole paise. */

export const CREDIT_REASONS = {
  return: 'Goods returned',
  discount: 'Discount given after the sale',
  deficiency: 'Problem with the goods or service',
  excess: 'Charged too much on the invoice',
  other: 'Other',
} as const;
export type CreditReason = keyof typeof CREDIT_REASONS;
export const DEBIT_REASONS = {
  short: 'Charged too little on the invoice',
  extra: 'More goods or work than billed',
  rate: 'Price or GST rate was higher',
  other: 'Other',
} as const;
/** The words for a saved reason, whichever kind of note it is. */
export const noteReason = (r: string) => ({ ...CREDIT_REASONS, ...DEBIT_REASONS, points: 'Loyalty points used' } as Record<string, string>)[r] ?? r;

/** Section 34(2): the last day a credit note may still reduce GST is 30 November after the year of the invoice (sooner if the annual return is filed). */
export function creditNoteLastDay(invoiceDay: string) {
  const [y, m] = invoiceDay.split('-').map(Number);
  return `${m >= 4 ? y + 1 : y}-11-30`;
}

export interface CreditBase { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }
export interface CreditItem extends CreditBase { id: string }
export interface CreditLine extends CreditBase { itemId: string; totalPaise: number }

const KEYS = ['taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise'] as const;
const add = (a: CreditBase, b: CreditBase): CreditBase => ({ taxablePaise: a.taxablePaise + b.taxablePaise, cgstPaise: a.cgstPaise + b.cgstPaise, sgstPaise: a.sgstPaise + b.sgstPaise, igstPaise: a.igstPaise + b.igstPaise });
const NONE: CreditBase = { taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };

/** What earlier credit notes have already taken off each invoice line. */
export function creditedByItem(lines: (CreditBase & { itemId: string })[]) {
  const by = new Map<string, CreditBase>();
  for (const l of lines) by.set(l.itemId, add(by.get(l.itemId) ?? NONE, l));
  return by;
}

export type CreditResult =
  | { ok: false; code: 'NOTHING' | 'NOT_ON_INVOICE' | 'TOO_MUCH'; itemId?: string; leftPaise?: number }
  | ({ ok: true; lines: CreditLine[]; roundOffPaise: number; totalPaise: number } & CreditBase);

/**
 * Tax goes back in the same share as the value. The note that takes the last of a line takes exactly the tax that is
 * left on it, and the note that clears the whole invoice totals exactly what is left, so nothing is ever a paisa off.
 */
export function computeCredit(
  invoice: { items: CreditItem[]; totalPaise: number; creditedPaise: number },
  before: (CreditBase & { itemId: string })[],
  want: { itemId: string; taxablePaise: number }[],
  withGst: boolean,
): CreditResult {
  const done = creditedByItem(before);
  const amounts = new Map<string, number>();
  for (const w of want) amounts.set(w.itemId, (amounts.get(w.itemId) ?? 0) + w.taxablePaise);
  const lines: CreditLine[] = [];
  for (const [itemId, taxablePaise] of amounts) {
    if (!taxablePaise) continue;
    const item = invoice.items.find((i) => i.id === itemId);
    if (!item) return { ok: false, code: 'NOT_ON_INVOICE', itemId };
    const had = done.get(itemId) ?? NONE;
    const leftPaise = item.taxablePaise - had.taxablePaise;
    if (taxablePaise < 0 || taxablePaise > leftPaise) return { ok: false, code: 'TOO_MUCH', itemId, leftPaise };
    const tax = (k: 'cgstPaise' | 'sgstPaise' | 'igstPaise') => {
      if (!withGst) return 0;
      const left = item[k] - had[k];
      return taxablePaise === leftPaise ? left : Math.min(left, Math.round((item[k] * taxablePaise) / item.taxablePaise));
    };
    const l = { taxablePaise, cgstPaise: tax('cgstPaise'), sgstPaise: tax('sgstPaise'), igstPaise: tax('igstPaise') };
    lines.push({ itemId, ...l, totalPaise: l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise });
  }
  if (!lines.length) return { ok: false, code: 'NOTHING' };
  const sum = lines.reduce<CreditBase>(add, NONE);
  const exact = KEYS.reduce((s, k) => s + sum[k], 0);
  const after = creditedByItem([...before, ...lines]);
  const clears = invoice.items.every((i) => KEYS.every((k) => (after.get(i.id) ?? NONE)[k] === i[k]));
  const left = invoice.totalPaise - invoice.creditedPaise;
  const totalPaise = clears ? left : Math.min(left, Math.round(exact / 100) * 100);
  return { ok: true, lines, ...sum, roundOffPaise: totalPaise - exact, totalPaise };
}

/** A debit note charges more on lines of the invoice, at each line's own GST rate and in the same way (CGST + SGST or IGST). */
export function computeDebit(items: { id: string; gstBp: number }[], want: { itemId: string; taxablePaise: number }[], o: { intraState: boolean; registered: boolean }) {
  const rows = want.filter((w) => w.taxablePaise > 0);
  const input = rows.map((w) => ({ qty: 1, unitPaise: w.taxablePaise, discountPaise: 0, gstBp: items.find((i) => i.id === w.itemId)?.gstBp ?? -1 }));
  if (!rows.length) return { ok: false as const, code: 'NOTHING' as const };
  if (input.some((i) => i.gstBp < 0)) return { ok: false as const, code: 'NOT_ON_INVOICE' as const };
  const { lines, subtotalPaise: _s, discountPaise: _d, ...head } = computeInvoice(input, o);
  return { ok: true as const, lines: lines.map((l, n) => ({ itemId: rows[n].itemId, ...l })), ...head };
}
