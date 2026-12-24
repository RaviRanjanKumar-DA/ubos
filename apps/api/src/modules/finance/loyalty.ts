import { LOYALTY, pointsBalance, pointsExpiry, pointsFor, takeFromLots, type LoyaltyKind } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { tenantFeatures } from '../../common/auth-for';
import { contextStore } from '../../common/context';
import { istDate } from '../../common/ist';

/**
 * The points book (8.6). Every change goes through give() or take(), one customer at a time, inside the transaction of
 * the payment or note behind it, so points can never be used twice or stay behind when the money goes back.
 */
type Source = { tenantId: string; customerId: string; kind: LoyaltyKind; points: number; sourceId?: string | null; invoiceId?: string | null; note?: string | null; valuePaise?: number | null };

const userId = () => contextStore.getStore()?.auth?.userId ?? null;
const lockCustomer = (tx: Tx, customerId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`loyalty:${customerId}`}))`;
const lots = (tx: Tx, customerId: string) => tx.loyaltyEntry.findMany({ where: { customerId, left: { not: 0 } }, orderBy: { createdAt: 'asc' }, select: { id: true, left: true, expiresAt: true } });

export async function balanceOf(tx: Tx, customerId: string) { return pointsBalance(await lots(tx, customerId), new Date()); }

/** Locks the customer's points until the transaction ends, then reads the balance. */
export async function lockedBalance(tx: Tx, customerId: string) { await lockCustomer(tx, customerId); return balanceOf(tx, customerId); }

/** Adds points. What the customer owes from points taken back earlier is settled first. */
export async function give(tx: Tx, s: Source) {
  await lockCustomer(tx, s.customerId);
  let left = s.points;
  for (const l of await lots(tx, s.customerId)) {
    if (l.left >= 0 || !left) continue;
    const n = Math.min(-l.left, left);
    left -= n;
    await tx.loyaltyEntry.update({ where: { id: l.id }, data: { left: { increment: n } } });
  }
  const rules = await tx.loyaltySetting.findUnique({ where: { tenantId: s.tenantId }, select: { expiryMonths: true } });
  return tx.loyaltyEntry.create({ data: { ...s, left, expiresAt: pointsExpiry(new Date(), rules?.expiryMonths ?? null), createdById: userId() } });
}

/** Takes points. What no points are left for stays as a minus, and new points settle it. */
export async function take(tx: Tx, s: Source, first?: { id: string }) {
  await lockCustomer(tx, s.customerId);
  const { take: from, short } = takeFromLots(await lots(tx, s.customerId), s.points, new Date(), first?.id);
  for (const f of from) await tx.loyaltyEntry.update({ where: { id: f.id }, data: { left: { decrement: f.points } } });
  return tx.loyaltyEntry.create({ data: { ...s, points: -s.points, left: -short, createdById: userId() } });
}

/** Points for a payment just recorded, when the owner has switched points on. */
export async function earnPoints(tx: Tx, p: { id: string; tenantId: string; customerId: string; invoiceId: string | null; amountPaise: number; receivedAt: Date }) {
  const rules = await tx.loyaltySetting.findUnique({ where: { tenantId: p.tenantId } });
  if (!rules?.enabled || !rules.startedAt || istDate(p.receivedAt) < istDate(rules.startedAt)) return;
  if (!(await tenantFeatures(tx)).features.has('svc.loyalty')) return;
  const points = Math.min(LOYALTY.maxPoints, pointsFor(p.amountPaise, rules.earnPer100));
  if (!points) return;
  const c = await tx.customer.findUnique({ where: { id: p.customerId }, select: { erasedAt: true, isWalkIn: true } });
  if (!c || c.erasedAt || c.isWalkIn) return; // the walk-in record is many people
  await give(tx, { tenantId: p.tenantId, customerId: p.customerId, kind: 'earn', points, sourceId: p.id, invoiceId: p.invoiceId });
}

/** What an invoice's payments still count for, after points already taken back. */
async function earnedOn(tx: Tx, invoiceId: string) {
  const s = await tx.loyaltyEntry.aggregate({ where: { invoiceId, kind: { in: ['earn', 'reverse', 'refund'] } }, _sum: { points: true } });
  return Math.max(0, s._sum.points ?? 0);
}

/** A payment was voided: the points it gave go back. */
export async function takePointsBack(tx: Tx, paymentId: string) {
  const e = await tx.loyaltyEntry.findFirst({ where: { sourceId: paymentId, kind: 'earn' } });
  if (!e) return;
  await lockCustomer(tx, e.customerId);
  if (await tx.loyaltyEntry.count({ where: { sourceId: paymentId, kind: 'reverse' } })) return;
  const points = e.invoiceId ? Math.min(e.points, await earnedOn(tx, e.invoiceId)) : e.points;
  if (points) await take(tx, { tenantId: e.tenantId, customerId: e.customerId, kind: 'reverse', points, sourceId: paymentId, invoiceId: e.invoiceId }, e);
}

/** Money of an invoice was paid back: the same share of its points goes back. */
export async function takePointsForRefund(tx: Tx, inv: { id: string; tenantId: string; paidPaise: number; refundedPaise: number }, noteId: string, amountPaise: number) {
  const first = await tx.loyaltyEntry.findFirst({ where: { invoiceId: inv.id, kind: 'earn' }, orderBy: { createdAt: 'desc' } });
  const kept = inv.paidPaise - inv.refundedPaise;
  if (!first || kept <= 0) return;
  await lockCustomer(tx, first.customerId);
  const had = await earnedOn(tx, inv.id);
  const points = Math.min(had, Math.floor((had * amountPaise) / kept));
  if (points) await take(tx, { tenantId: inv.tenantId, customerId: first.customerId, kind: 'refund', points, sourceId: noteId, invoiceId: inv.id }, first);
}

/** The refund was a mistake: its points come back. */
export async function undoPointsForRefund(tx: Tx, noteId: string) {
  const e = await tx.loyaltyEntry.findFirst({ where: { sourceId: noteId, kind: 'refund' }, orderBy: { createdAt: 'desc' } });
  if (e && e.points < 0) await give(tx, { tenantId: e.tenantId, customerId: e.customerId, kind: 'refund', points: -e.points, sourceId: noteId, invoiceId: e.invoiceId, note: 'Refund removed' });
}

/** The credit note that points paid for was cancelled: the points can be used again. */
export async function givePointsBack(tx: Tx, noteId: string) {
  const e = await tx.loyaltyEntry.findFirst({ where: { sourceId: noteId, kind: 'redeem' } });
  if (e) await give(tx, { tenantId: e.tenantId, customerId: e.customerId, kind: 'return', points: -e.points, sourceId: noteId, invoiceId: e.invoiceId });
}

/** The customer's own view, also used by the customer portal. */
export async function pointsOf(tx: Tx, customerId: string) {
  const now = new Date(), soon = new Date(now.getTime() + 30 * 86_400_000);
  const [open, entries] = await Promise.all([
    lots(tx, customerId),
    tx.loyaltyEntry.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, kind: true, points: true, left: true, expiresAt: true, valuePaise: true, note: true, createdAt: true } }),
  ]);
  const balance = pointsBalance(open, now);
  const going = open.filter((l) => l.left > 0 && l.expiresAt && l.expiresAt > now && l.expiresAt <= soon);
  const expiring = Math.min(Math.max(0, balance), going.reduce((n, l) => n + l.left, 0));
  return { balance, expiring, expiringAt: expiring ? going.map((l) => l.expiresAt!).sort((a, b) => +a - +b)[0] : null, entries };
}
