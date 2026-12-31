import { heldUntil, type HeldAccess } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { decrypt } from '../../auth/crypto';
import { ctx } from '../../common/context';
import { pagesBase } from '../../common/addresses';

/** The parts of a checkout order (8.15) that invoices, reminders and access need to know. */

export const orderUrl = (org: string, token: string) => `${pagesBase()}/pay/${encodeURIComponent(org)}/o/${token}`;

/**
 * Called whenever what is paid on an invoice changes. While parts of a checkout order are still open, the access it
 * gave runs to the next payment day; once everything is paid it runs as long as was bought. Access that was taken
 * away or renewed by a person since then is left alone.
 */
export async function holdOrderAccess(tx: Tx, invoiceId: string, nextDueAt: Date | null) {
  const o = await tx.checkoutOrder.findFirst({ where: { invoiceId, status: 'paid', parts: { gt: 1 } }, include: { page: { select: { holdAccess: true, graceDays: true } } } });
  if (!o || (o.settledAt && !nextDueAt)) return;
  await tx.checkoutOrder.update({ where: { id: o.id }, data: { settledAt: nextDueAt ? null : new Date() } });
  if (!o.page.holdAccess) return;
  for (const a of o.accesses as unknown as HeldAccess[]) {
    await tx.customerAccess.updateMany({
      where: { id: a.id, status: 'active', OR: [{ renewedAt: null }, { renewedAt: { lte: o.paidAt! } }] },
      data: { expiresAt: heldUntil(a, nextDueAt, o.page.graceDays), ...(nextDueAt ? {} : { reminderStage: 0 }) },
    });
  }
}

/** Access that is still being paid for in parts. */
export async function heldAccessIds(tx: Tx) {
  const rows = await tx.checkoutOrder.findMany({ where: { status: 'paid', settledAt: null, parts: { gt: 1 }, page: { holdAccess: true } }, select: { accesses: true } });
  return new Set(rows.flatMap((r) => (r.accesses as unknown as HeldAccess[]).map((a) => a.id)));
}

/** The buyer's own page for an order paid in parts, where the next part is paid. Null for any other invoice. */
export async function orderLinkFor(tx: Tx, invoiceId: string) {
  const o = await tx.checkoutOrder.findFirst({ where: { invoiceId, status: 'paid', parts: { gt: 1 } }, select: { tokenEnc: true } });
  return o ? orderUrl(ctx().tenant!.slug, decrypt(o.tokenEnc)) : null;
}
