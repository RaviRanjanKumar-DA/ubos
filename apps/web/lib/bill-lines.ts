import { beforeGst } from '@ubos/shared';
import { toPaise } from './money';

/** One line of a bill as it is typed. */
export interface BillLine { description: string; hsnSac: string; qty: string; unit: string; discount: string; gstBp: number; /** A line of a purchase order (8.20). */ orderItemId?: string; packageId?: string | null }
export const emptyLine = (gstBp = 1800): BillLine => ({ description: '', hsnSac: '', qty: '1', unit: '', discount: '', gstBp });

/** The lines as the server and computeInvoice() take them. With `gstInside` the typed prices already hold the GST. */
export function readLines(lines: BillLine[], gstInside = false) {
  const net = (paise: number, l: BillLine) => beforeGst(paise, l.gstBp, gstInside);
  return lines.map((l) => ({ description: l.description, hsnSac: l.hsnSac.trim() || null, qty: Math.max(0, Math.floor(Number(l.qty) || 0)), unitPaise: net(toPaise(l.unit) ?? 0, l), discountPaise: net(toPaise(l.discount || '0') ?? 0, l), gstBp: l.gstBp }));
}
