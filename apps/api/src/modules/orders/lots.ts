import { z } from 'zod';
import { dayGap, LOT_PROBLEMS, lotCode, lotProblem, pickLots, type LotIn, type LotKind, type LotTake } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { istDate } from '../../common/ist';
import { BadRequestException, ConflictException } from '../../http/exceptions';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a day');
export const LotDates = z.object({ mfgOn: Day.nullable().default(null), expiresOn: Day.nullable().default(null) });
export const LotCode = z.string().trim().min(1).max(60);
/** Numbers typed for goods that come in, and numbers chosen for goods that go out. */
export const LotsIn = z.array(LotDates.extend({ code: LotCode, qty: z.number().int().min(1).max(1_000_000) }).strict()).max(1000).default([]);
export const LotsOut = z.array(z.object({ lotId: z.string().uuid(), qty: z.number().int().min(1).max(1_000_000) }).strict()).max(1000).default([]).refine((l) => new Set(l.map((x) => x.lotId)).size === l.length, 'A number is there twice');

/** What a stock change says about batches and serial numbers. All optional: without it UBOS picks what ends first. */
export interface LotChange {
  lotsIn?: LotIn[]; // numbers of goods that come in; pieces without one stay "without a number"
  lots?: LotTake[]; // chosen numbers
  back?: boolean; // the pieces of this dispatch come back
  sourceId?: string | null; // the purchase they came with; leaving again, its pieces go first
  looseOnly?: boolean; // only pieces without a number
}
interface Move extends LotChange { workspaceId: string; packageId: string; locationId: string; kind: string; orderId?: string | null; dispatchId?: string | null; note?: string | null }
interface Product { name: string; lotKind: string }

/** Goods that go to a customer: nothing expired. */
const SOLD = new Set(['dispatch', 'sale']);

export const today = () => istDate(new Date());
const bad = (code: string, message: string, details?: Record<string, unknown>): never => { throw new BadRequestException({ code, message, details }); };
/** One change of a product's numbers at a time. */
export const lockLots = (tx: Tx, packageId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`LOTS:${packageId}`}))`;

export async function lotsAt(tx: Tx, packageId: string, locationId: string) {
  const rows = await tx.stockLotLevel.findMany({ where: { packageId, locationId, qty: { gt: 0 } }, include: { lot: true }, take: 5000 });
  return rows.map((r) => ({ lotId: r.lotId, qty: r.qty, code: r.lot.code, expiresOn: r.lot.expiresOn, mfgOn: r.lot.mfgOn }));
}

async function book(tx: Tx, m: Move, lotId: string, qty: number) {
  if (qty > 0) await tx.stockLotLevel.upsert({ where: { tenantId_lotId_locationId: { tenantId: tenantId(), lotId, locationId: m.locationId } }, create: { tenantId: tenantId(), lotId, packageId: m.packageId, locationId: m.locationId, qty }, update: { qty: { increment: qty } } });
  else if (!(await tx.stockLotLevel.updateMany({ where: { lotId, locationId: m.locationId, qty: { gte: -qty } }, data: { qty: { decrement: -qty } } })).count) bad('LOT_SHORT', 'There are not that many pieces with this number here');
  await tx.stockLotMove.create({ data: { tenantId: tenantId(), lotId, locationId: m.locationId, kind: m.kind, qty, orderId: m.orderId ?? null, dispatchId: m.dispatchId ?? null, sourceId: m.sourceId ?? null, note: m.note?.slice(0, 500) ?? null, userId: auth().userId } });
}

/** A serial number is one piece, so it can be in stock only once. */
async function notHereAlready(tx: Tx, p: Product, lotIds: string[]) {
  const twice = await tx.stockLotLevel.findFirst({ where: { lotId: { in: lotIds }, qty: { gt: 0 } }, include: { lot: { select: { code: true } } } });
  if (twice) throw new ConflictException({ code: 'SERIAL_IN_STOCK', message: `${twice.lot.code} of ${p.name} is already in stock` });
}

/** Writes typed numbers down. The same batch again must have the same dates. */
export async function addLots(tx: Tx, m: Move, p: Product, qty: number) {
  const typed = m.lotsIn ?? [], problem = lotProblem(p.lotKind as LotKind, typed, qty);
  if (problem) bad('LOT_PROBLEM', `${p.name}: ${LOT_PROBLEMS[problem]}`);
  const known = new Map((await tx.stockLot.findMany({ where: { packageId: m.packageId, code: { in: typed.map((l) => lotCode(l.code)) } } })).map((l) => [l.code, l]));
  if (p.lotKind === 'serial') await notHereAlready(tx, p, [...known.values()].map((l) => l.id));
  for (const l of typed) {
    const code = lotCode(l.code), old = known.get(code), dates = { mfgOn: l.mfgOn ?? null, expiresOn: l.expiresOn ?? null };
    if (old && ((dates.expiresOn && old.expiresOn && dates.expiresOn !== old.expiresOn) || (dates.mfgOn && old.mfgOn && dates.mfgOn !== old.mfgOn))) bad('LOT_DATES_DIFFER', `${code} of ${p.name} is already there with another date. Check the number, or correct its dates first.`);
    const lot = old ? await tx.stockLot.update({ where: { id: old.id }, data: { mfgOn: old.mfgOn ?? dates.mfgOn, expiresOn: old.expiresOn ?? dates.expiresOn } }) : await tx.stockLot.create({ data: { ...dates, tenantId: tenantId(), workspaceId: m.workspaceId, packageId: m.packageId, code } });
    await book(tx, m, lot.id, l.qty);
  }
}

/**
 * Keeps batches and serial numbers in step with a change of the stock on hand; called by changeStock, which holds the
 * locks on that stock and its numbers. The pieces with a number are never more than the pieces on hand. Returns what moved.
 */
export async function moveLots(tx: Tx, m: Move, p: Product, change: number, onHandAfter: number): Promise<LotTake[]> {
  if (change > 0) {
    let coming = m.lots ?? [];
    if (m.back && m.dispatchId) { // whatever of this dispatch is still outside
      const out = await tx.stockLotMove.groupBy({ by: ['lotId'], where: { dispatchId: m.dispatchId, lot: { packageId: m.packageId } }, _sum: { qty: true } });
      let left = change;
      coming = out.map((o) => { const qty = Math.min(left, -(o._sum.qty ?? 0)); left -= Math.max(0, qty); return { lotId: o.lotId, qty }; }).filter((l) => l.qty > 0);
    }
    if (coming.reduce((n, l) => n + l.qty, 0) > change) bad('LOT_PROBLEM', `${p.name}: ${LOT_PROBLEMS.TOO_MANY}`);
    if (p.lotKind === 'serial' && coming.length) {
      if (coming.some((l) => l.qty !== 1)) bad('LOT_PROBLEM', `${p.name}: ${LOT_PROBLEMS.SERIAL_QTY}`);
      await notHereAlready(tx, p, coming.map((l) => l.lotId));
    }
    for (const l of coming) await book(tx, m, l.lotId, l.qty);
    if (m.lotsIn?.length) await addLots(tx, m, p, change);
    return coming;
  }
  const need = -change, have = await lotsAt(tx, m.packageId, m.locationId), day = today();
  const loose = onHandAfter + need - have.reduce((n, l) => n + l.qty, 0), chosen = m.lots ?? [];
  if (m.looseOnly) return loose >= need ? [] : bad('LOT_REQUIRED', `Only ${loose} pieces of ${p.name} here have no number. Choose the batch or serial number.`);
  for (const c of chosen) {
    const l = have.find((x) => x.lotId === c.lotId);
    if (!l || l.qty < c.qty) return bad('LOT_SHORT', `${p.name}: there are not that many pieces of ${l?.code ?? 'this number'} here`);
    if (SOLD.has(m.kind) && l.expiresOn && l.expiresOn < day) bad('LOT_EXPIRED', `${l.code} of ${p.name} expired on ${l.expiresOn}. It cannot be sent.`);
  }
  const rest = need - chosen.reduce((n, l) => n + l.qty, 0);
  if (rest < 0) bad('LOT_PROBLEM', `${p.name}: ${LOT_PROBLEMS.TOO_MANY}`);
  const left = have.map((l) => ({ ...l, qty: l.qty - (chosen.find((c) => c.lotId === l.lotId)?.qty ?? 0) }));
  const came = m.sourceId ? (await tx.stockLotMove.findMany({ where: { sourceId: m.sourceId, lot: { packageId: m.packageId } }, distinct: ['lotId'], select: { lotId: true } })).map((x) => x.lotId) : [];
  let take = [...chosen];
  if (rest > 0 && p.lotKind === 'serial') {
    // Which piece it was cannot be guessed, unless all pieces of that purchase go, or enough have no number.
    const theirs = left.filter((l) => came.includes(l.lotId) && l.qty > 0);
    if (theirs.length && theirs.length === rest) take = [...take, ...theirs.map((l) => ({ lotId: l.lotId, qty: 1 }))];
    else if (loose < rest) bad('SERIAL_REQUIRED', `Choose the serial numbers of ${p.name}: ${need} needed`, { packageId: m.packageId });
  } else if (rest > 0) {
    const r = pickLots(left, loose, rest, { today: day, expiredToo: !SOLD.has(m.kind), first: came });
    if (r.short) bad('LOT_EXPIRED', `${r.short} of the pieces of ${p.name} left here have expired and cannot be sent`);
    take = [...take, ...r.take];
  }
  const sum = new Map<string, number>();
  for (const l of take) sum.set(l.lotId, (sum.get(l.lotId) ?? 0) + l.qty);
  for (const [lotId, qty] of sum) await book(tx, m, lotId, -qty);
  return [...sum].map(([lotId, qty]) => ({ lotId, qty }));
}

export interface SentLot { dispatchId: string; packageId: string; code: string; expiresOn: string | null; qty: number }
/** The numbers that went out with each dispatch of an order, for its page and the printed bill. */
export async function lotsSent(tx: Tx, orderId: string): Promise<SentLot[]> {
  const rows = await tx.stockLotMove.findMany({ where: { orderId, kind: 'dispatch' }, orderBy: { createdAt: 'asc' }, take: 5000, include: { lot: { select: { packageId: true, code: true, expiresOn: true } } } });
  return rows.map((r) => ({ dispatchId: r.dispatchId!, ...r.lot, qty: -r.qty }));
}
/** The numbers that went out with a sale at the counter (8.32), without what came back. */
export async function lotsSold(tx: Tx, invoiceId: string) {
  const sale = await tx.posSale.findUnique({ where: { invoiceId }, select: { id: true, items: { select: { packageId: true, name: true } } } });
  if (!sale) return [];
  const moves = await tx.stockLotMove.findMany({ where: { sourceId: sale.id }, orderBy: { createdAt: 'asc' }, take: 5000, include: { lot: { select: { id: true, packageId: true, code: true, expiresOn: true } } } });
  const out = new Map<string, { lotId: string; packageId: string; code: string; expiresOn: string | null; qty: number; name: string }>();
  for (const { lot, qty } of moves) {
    const l = out.get(lot.id) ?? { lotId: lot.id, packageId: lot.packageId, code: lot.code, expiresOn: lot.expiresOn, qty: 0, name: sale.items.find((i) => i.packageId === lot.packageId)?.name ?? '' };
    out.set(lot.id, { ...l, qty: l.qty - qty });
  }
  return [...out.values()].filter((l) => l.qty > 0);
}
/** Batch and serial numbers for a printed bill made from an order; returned goods are left out. */
export async function lotsOnBill(tx: Tx, invoiceId: string) {
  const o = await tx.salesOrder.findFirst({ where: { invoiceId }, select: { id: true, items: { select: { packageId: true, name: true } }, dispatches: { where: { status: { not: 'returned' } }, select: { id: true } } } });
  if (!o) return lotsSold(tx, invoiceId);
  if (!o.dispatches.length) return [];
  const live = new Set(o.dispatches.map((d) => d.id));
  return (await lotsSent(tx, o.id)).filter((l) => live.has(l.dispatchId)).map(({ dispatchId: _d, packageId, ...l }) => ({ ...l, name: o.items.find((i) => i.packageId === packageId)?.name ?? '' }));
}
export const daysLeft = (expiresOn: string) => dayGap(today(), expiresOn);
