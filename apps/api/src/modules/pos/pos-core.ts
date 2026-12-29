import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  counterNumber, creditNoteLastDay, drawerPaise, financialYear, gstByRate, lotCode, normalizeMobile, offPct, posBill, POS_LIMITS, POS_MODES, returnValue, settle, shareOff, shelfPrice, validGstin,
  type PosFlag, type PosMode, type PriceTier,
} from '@ubos/shared';
import type { Tx } from '@ubos/database';
import type { PosCounter, PosShift } from '@prisma/client';
import { auth, tenantId } from '../../common/context';
import { findCustomer } from '../../common/customers';
import { DbService } from '../../common/db.service';
import { istDate } from '../../common/ist';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException } from '../../http/exceptions';
import type { CreditNotesController } from '../finance/credit-notes.controller';
import { billBuyer } from '../finance/direct-bills.controller';
import { recordInvoicePayment } from '../finance/invoice-payments';
import { draftInvoice, issueInvoice } from '../finance/invoices.controller';
import { lotsSold } from '../orders/lots';
import { changeStock } from '../orders/stock';

const Paise = z.number().int().min(0).max(1_000_000_000), MODES = Object.keys(POS_MODES) as [PosMode, ...PosMode[]];
export const Device = z.string().regex(/^[A-Za-z0-9-]{20,64}$/);
export const deviceHash = (d: string) => createHash('sha256').update(d).digest('hex');
const Serials = z.array(z.string().trim().min(1).max(60)).max(1000).default([]);
export const SaleIn = z.object({
  clientId: z.string().uuid(), shiftId: z.string().uuid(), device: Device, soldAt: z.coerce.date(),
  offline: z.object({ fy: z.string().regex(/^\d{2}-\d{2}$/), n: z.number().int().min(1).max(9_999_999) }).strict().nullable().default(null),
  lines: z.array(z.object({
    packageId: z.string().uuid().nullable().default(null), name: z.string().trim().min(1).max(200), qty: z.number().int().min(1).max(POS_LIMITS.qty), unitPaise: Paise, offPaise: Paise.default(0),
    gstBp: z.number().int().min(0).max(4000).default(0), serials: Serials,
  }).strict().refine((l) => l.offPaise <= l.qty * l.unitPaise, 'A discount cannot be more than the amount')).min(1).max(POS_LIMITS.lines),
  billOffPaise: Paise.default(0), totalPaise: Paise,
  given: z.array(z.object({ mode: z.enum(MODES), amountPaise: Paise, reference: z.string().trim().max(80).nullable().default(null) }).strict()).max(6).default([]),
  buyer: z.object({ name: z.string().trim().max(120).default(''), mobile: z.string().trim().max(20).default(''), gstin: z.union([z.literal(''), z.string().trim().toUpperCase().refine(validGstin, 'That GSTIN is not valid')]).default(''), address: z.string().trim().max(500).default('') }).strict().nullable().default(null),
}).strict();
export type SaleInput = z.infer<typeof SaleIn>;
export const ReturnIn = z.object({
  shiftId: z.string().uuid(), device: Device, refundMode: z.enum(MODES).default('cash'), reference: z.string().trim().max(80).nullable().default(null), note: z.string().trim().max(300).nullable().default(null),
  items: z.array(z.object({ itemId: z.string().uuid(), qty: z.number().int().min(1).max(POS_LIMITS.qty), toStock: z.boolean().default(true), serials: Serials }).strict()).min(1).max(POS_LIMITS.lines).refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'A line is there twice'),
}).strict();

const bad = (code: string, message: string, details?: Record<string, unknown>): never => { throw new BadRequestException({ code, message, details }); };
const canManage = () => !!auth().permissions['pos.manage'];

/** Does something that may be refused, without losing the rest of the sale. */
async function attempt<T>(tx: Tx, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: HttpException }> {
  await tx.$executeRawUnsafe('SAVEPOINT pos_try');
  try { const value = await fn(); await tx.$executeRawUnsafe('RELEASE SAVEPOINT pos_try'); return { ok: true, value }; }
  catch (e) {
    if (!(e instanceof HttpException)) throw e;
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT pos_try');
    return { ok: false, error: e };
  }
}

export async function shiftOf(tx: Tx, workspaceId: string, id: string) {
  const s = await tx.posShift.findFirst({ where: { id, workspaceId }, include: { counter: true } });
  if (!s) throw new NotFoundException({ code: 'SHIFT_NOT_FOUND', message: 'Shift not found' });
  return s;
}
/** The shift this device works in right now. */
async function ownShift(tx: Tx, workspaceId: string, id: string, device: string) {
  const s = await shiftOf(tx, workspaceId, id);
  if (s.status !== 'open') throw new ConflictException({ code: 'SHIFT_CLOSED', message: 'This shift is closed. Open a new one.' });
  if (s.deviceKey !== deviceHash(device)) throw new ConflictException({ code: 'OTHER_DEVICE', message: 'This counter is now open on another device' });
  return s;
}

/** The number that is already on the printed bill. Used by somebody else meanwhile: the counter's next one, and somebody has to look at it. */
async function offlineNumber(tx: Tx, code: string, fy: string, n: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${tenantId()}:${code}:${fy}`}))`;
  const where = { tenantId_prefix_fy: { tenantId: tenantId(), prefix: code, fy } }, s = await tx.invoiceSeries.upsert({ where, create: { tenantId: tenantId(), prefix: code, fy, next: 1 }, update: {} });
  const free = n < s.next + 1000 && !(await tx.invoice.findFirst({ where: { number: counterNumber(code, fy, n) }, select: { id: true } }));
  const use = free ? n : s.next;
  await tx.invoiceSeries.update({ where, data: { next: Math.max(s.next, use + 1) } });
  return { number: counterNumber(code, fy, use), changed: !free };
}

type Counter = PosCounter;
interface StockLine { packageId: string | null; name: string; qty: number; serials: string[] }
/** Takes the goods of one line out of the stock. `lenient`: they are gone already, so what the stock has is taken and the rest is noted. */
async function takeOut(tx: Tx, counter: Counter, saleId: string, number: string, line: StockLine, serial: boolean, lenient: boolean): Promise<{ took: number; note: string | null }> {
  const base = { workspaceId: counter.workspaceId, packageId: line.packageId!, locationId: counter.locationId!, kind: 'sale' as const, sourceId: saleId, note: number };
  const codes = [...new Set(line.serials.map(lotCode))], known = codes.length ? await tx.stockLot.findMany({ where: { packageId: base.packageId, code: { in: codes } }, select: { id: true, code: true } }) : [];
  if (!lenient) {
    const gone = codes.find((c) => !known.some((k) => k.code === c));
    if (gone) bad('LOT_SHORT', `${gone} is not a number of ${line.name}`);
    await changeStock(tx, { ...base, onHand: -line.qty, lots: known.map((k) => ({ lotId: k.id, qty: 1 })) });
    return { took: line.qty, note: null };
  }
  const full = await attempt(tx, () => changeStock(tx, { ...base, onHand: -line.qty, lots: known.map((k) => ({ lotId: k.id, qty: 1 })) }));
  if (full.ok) return { took: line.qty, note: null };
  const at = await tx.stockLevel.findUnique({ where: { tenantId_packageId_locationId: { tenantId: tenantId(), packageId: base.packageId, locationId: base.locationId } } });
  const some = Math.min(line.qty, Math.max(0, (at?.onHand ?? 0) - (at?.reserved ?? 0)));
  const part = some > 0 && !serial ? await attempt(tx, () => changeStock(tx, { ...base, onHand: -some })) : null, took = part?.ok ? some : 0;
  return { took, note: `${line.name}: ${line.qty - took} of ${line.qty} not taken from the stock. ${full.error.message}` };
}

/** One sale: the bill with its number, the money and the stock, all of it or nothing. The same sale sent again changes nothing. */
export async function sell(db: DbService, tx: Tx, workspaceId: string, input: SaleInput) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pos-sale:${tenantId()}:${input.clientId}`}))`;
  const done = await tx.posSale.findUnique({ where: { tenantId_clientId: { tenantId: tenantId(), clientId: input.clientId } }, include: { invoice: { select: { number: true } } } });
  if (done) {
    // The answer never reached the device, so it printed a number of its own: somebody has to know which bill that is.
    const printed = input.offline && counterNumber((await shiftOf(tx, workspaceId, input.shiftId)).counter.code, input.offline.fy, input.offline.n);
    if (printed && !done.offline && !done.flags.includes('number')) {
      done.flags.push('number');
      await tx.posSale.update({ where: { id: done.id }, data: { flags: done.flags, flagNote: [done.flagNote, `The printed bill says ${printed}`].filter(Boolean).join('\n') } });
    }
    return { id: done.id, number: done.invoice.number!, flags: done.flags, again: true };
  }
  const late = !!input.offline, flags = new Set<PosFlag>(), notes: string[] = [];
  const shift = late ? await shiftOf(tx, workspaceId, input.shiftId) : await ownShift(tx, workspaceId, input.shiftId, input.device), counter = shift.counter;
  const seller = await tx.billingProfile.findUnique({ where: { workspaceId } });
  if (!seller) return bad('NO_BILLING_PROFILE', 'Add your billing details first (Invoices → Billing details)');
  const registered = !!seller.gstin;

  // What is sold, at the price of today. Without internet the goods are gone at the price the device knew.
  const ids = [...new Set(input.lines.flatMap((l) => l.packageId ?? []))], products = await tx.package.findMany({ where: { id: { in: ids }, workspaceId, ...(late ? {} : { isArchived: false }) } });
  const total = new Map<string, number>();
  for (const l of input.lines) if (l.packageId) total.set(l.packageId, (total.get(l.packageId) ?? 0) + l.qty);
  const lines = input.lines.map((l) => {
    if (!l.packageId) return { ...l, product: null };
    const p = products.find((x) => x.id === l.packageId);
    if (!p) return bad('PRODUCT_NOT_FOUND', `${l.name} is no longer sold here`);
    const gstBp = Math.round(Number(p.gstRate) * 100), price = shelfPrice({ mrpPaise: p.mrpPaise, offerPaise: p.offerPaise, tiers: p.priceTiers as unknown as PriceTier[], gstBp }, { withGst: counter.pricesWithGst, registered }, total.get(p.id));
    if (price !== l.unitPaise || gstBp !== l.gstBp) {
      if (!late) throw new ConflictException({ code: 'PRICE_CHANGED', message: `The price of ${p.name} has changed. Please check the bill again.` });
      flags.add('price'); notes.push(`${p.name}: ₹${l.unitPaise / 100} instead of ₹${price / 100}`);
    }
    return { ...l, gstBp: late ? l.gstBp : gstBp, name: p.name, product: p };
  });
  const bill = posBill(lines, input.billOffPaise, registered);
  if (bill.totalPaise !== input.totalPaise) {
    if (!late) throw new ConflictException({ code: 'PRICE_CHANGED', message: 'The amount has changed. Please check the bill again.' });
    flags.add('price'); notes.push(`₹${input.totalPaise / 100} on the printed bill`);
  }
  const pct = offPct(bill.shelfPaise, bill.offPaise);
  if (pct > counter.maxDiscountPct && !canManage()) {
    if (!late) throw new ForbiddenException({ code: 'DISCOUNT_LIMIT', message: `At most ${counter.maxDiscountPct}% discount can be given at this counter` });
    flags.add('discount'); notes.push(`${pct}% discount`);
  }
  const money = settle(bill.totalPaise, input.given);
  if (!money) return bad('TOO_MUCH', 'That is more than the bill');

  // Who bought it
  const b = input.buyer, mobile = b?.mobile ? normalizeMobile(b.mobile) : null;
  if (b?.mobile && !mobile) bad('INVALID_MOBILE', 'Enter a valid mobile number');
  if (money.duePaise > 0 && !counter.allowCredit) bad('NOT_PAID', 'The whole amount has to be paid at this counter');
  if (money.duePaise > 0 && !mobile) bad('NAME_NEEDED', 'Only a customer with a mobile number can pay later');
  const typed = b?.name || (mobile ? (await findCustomer(tx, { mobile }))?.customer.name ?? `Customer ${mobile.slice(-4)}` : '');
  const { customerId, name, ...own } = { name: undefined, ...(await billBuyer(db, tx, { buyer: { name: typed, mobile: mobile ?? '', email: '' }, customerGstin: b?.gstin || null, customerAddress: b?.address || null }, 'shop counter')) };

  // The bill. Goods handed over at the counter are supplied where the shop is, whoever buys them.
  let at = new Date(), given: { number: string; at: Date } | undefined;
  if (input.offline) {
    const now = at, from = Math.max(shift.openedAt.getTime() - 300_000, now.getTime() - POS_LIMITS.offlineDays * 86_400_000);
    at = new Date(Math.min(now.getTime(), Math.max(from, input.soldAt.getTime())));
    if (Math.abs(at.getTime() - input.soldAt.getTime()) > 300_000) { flags.add('clock'); notes.push(`The device said ${istDate(input.soldAt)}`); }
    const fy = financialYear(at), num = await offlineNumber(tx, counter.code, fy, fy === input.offline.fy ? input.offline.n : 1);
    const printed = counterNumber(counter.code, input.offline.fy, input.offline.n);
    if (num.number !== printed) { flags.add('number'); notes.push(`The printed bill says ${printed}`); }
    if (shift.status !== 'open') flags.add('late');
    given = { number: num.number, at };
  }
  const draft = await draftInvoice(db, tx, { id: null, workspaceId, customerId, name }, {
    ...own, placeOfSupply: seller.stateCode, items: bill.items.map((it, i) => ({ ...it, description: [lines[i].name, lines[i].serials.join(', ')].filter(Boolean).join(' · ').slice(0, 300), hsnSac: lines[i].product?.hsnSac ?? null })),
  }, null);
  const inv = await issueInvoice(db, tx, draft, given);
  let state = { ...inv };
  for (const p of money.paid) {
    const reference = input.given.find((g) => g.mode === p.mode && g.amountPaise === p.amountPaise)?.reference ?? null;
    await recordInvoicePayment(tx, state, { ...p, reference, receivedAt: at, userId: auth().userId, source: 'invoice' });
    state = { ...state, paidPaise: state.paidPaise + p.amountPaise, duePaise: state.duePaise - p.amountPaise };
  }

  // The stock, always in the same order so that two counters never wait for each other.
  const saleId = randomUUID(), took = lines.map(() => 0);
  if (counter.locationId) for (const [i, l] of [...lines.entries()].sort((x, y) => (x[1].packageId ?? '').localeCompare(y[1].packageId ?? ''))) {
    if (!l.product?.trackStock) continue;
    const r = await takeOut(tx, counter, saleId, inv.number!, l, l.product.lotKind === 'serial', late || counter.sellShort);
    took[i] = r.took;
    if (r.note) { flags.add('stock'); notes.push(r.note); }
  }
  const paid = (m: PosMode) => money.paid.filter((p) => p.mode === m).reduce((n, p) => n + p.amountPaise, 0);
  await tx.posSale.create({
    data: {
      id: saleId, tenantId: tenantId(), workspaceId, clientId: input.clientId, counterId: counter.id, shiftId: shift.id, invoiceId: inv.id, soldAt: at, offline: late, billOffPaise: input.billOffPaise,
      cashPaise: paid('cash'), upiPaise: paid('upi'), cardPaise: paid('card'), bankPaise: paid('bank'), givenPaise: paid('cash') + money.changePaise, flags: [...flags], flagNote: notes.join('\n').slice(0, 2000) || null, createdById: auth().userId,
      items: { create: lines.map((l, position) => ({ tenantId: tenantId(), invoiceItemId: draft.items.find((x) => x.position === position)!.id, packageId: l.packageId, position, name: l.name, qty: l.qty, unitPaise: l.unitPaise, offPaise: l.offPaise, stockQty: took[position], serials: l.serials })) },
    },
  });
  if (flags.size) await db.audit(tx, { workspaceId, entity: 'pos_sale', entityId: saleId, action: 'pos.sale_flagged', newValue: { number: inv.number, flags: [...flags], note: notes.join('; ').slice(0, 1000) } });
  return { id: saleId, number: inv.number!, flags: [...flags], again: false };
}

/** Goods come back: a credit note, the money, and the pieces into the stock if they can be sold again. */
export async function takeBack(db: DbService, notes: CreditNotesController, tx: Tx, workspaceId: string, saleId: string, input: z.infer<typeof ReturnIn>) {
  const shift = await ownShift(tx, workspaceId, input.shiftId, input.device);
  await tx.$queryRaw`SELECT "id" FROM "PosSale" WHERE "id" = ${saleId} FOR UPDATE`;
  const sale = await tx.posSale.findFirst({ where: { id: saleId, workspaceId }, include: { items: { include: { package: { select: { lotKind: true, trackStock: true } } } }, invoice: { include: { items: true } } } });
  if (!sale) throw new NotFoundException({ code: 'SALE_NOT_FOUND', message: 'Sale not found' });
  const credited = await tx.creditNoteItem.groupBy({ by: ['itemId'], where: { creditNote: { invoiceId: sale.invoiceId, status: 'issued', kind: 'credit' } }, _sum: { taxablePaise: true } });
  const rows = input.items.map((r) => {
    const item = sale.items.find((i) => i.id === r.itemId), line = sale.invoice.items.find((i) => i.id === item?.invoiceItemId);
    if (!item || !line) return bad('LINE_NOT_FOUND', 'That line is not on this bill');
    if (r.qty > item.qty - item.returnedQty) return bad('TOO_MANY', `Only ${item.qty - item.returnedQty} of ${item.name} can come back`);
    return { ...r, item, taxablePaise: returnValue({ taxablePaise: line.taxablePaise, qty: item.qty, returnedQty: item.returnedQty, creditedPaise: credited.find((c) => c.itemId === line.id)?._sum.taxablePaise ?? 0 }, r.qty) };
  });
  const worth = rows.filter((r) => r.taxablePaise > 0);
  if (!worth.length) bad('NOTHING', 'Nothing was paid for these goods, or they were credited already');
  const note = await notes.issue(tx, sale.invoiceId, {
    kind: 'credit', reason: 'return', note: input.note, withGst: istDate(new Date()) <= creditNoteLastDay(istDate(sale.invoice.issuedAt!)), lines: worth.map((r) => ({ itemId: r.item.invoiceItemId, taxablePaise: r.taxablePaise, qty: r.qty })),
  }, 'pos.return');
  const refundPaise = Math.min(note.totalPaise, Math.max(0, -note.duePaise));
  if (refundPaise) await notes.payBack(tx, note.id, { amountPaise: refundPaise, mode: input.refundMode, reference: input.reference }, 'pos.return');

  const out = await lotsSold(tx, sale.invoiceId), location = shift.counter.locationId;
  for (const r of [...rows].sort((a, b) => (a.item.packageId ?? '').localeCompare(b.item.packageId ?? ''))) {
    const back = r.toStock && location && r.item.package?.trackStock ? Math.min(r.qty, r.item.stockQty) : 0;
    await tx.posSaleItem.update({ where: { id: r.item.id }, data: { returnedQty: { increment: r.qty }, stockQty: { decrement: Math.min(r.item.stockQty, r.qty) } } });
    if (!back) continue;
    const mine = out.filter((l) => l.packageId === r.item.packageId && l.qty > 0), codes = r.serials.map(lotCode), serial = r.item.package!.lotKind === 'serial', all = mine.reduce((n, l) => n + l.qty, 0);
    const from = codes.length ? mine.filter((l) => codes.includes(l.code)) : mine;
    if (serial && codes.length !== back && all > back) bad('SERIAL_REQUIRED', `Choose which serial numbers of ${r.item.name} came back`);
    if (serial && codes.length && from.length !== codes.length) bad('LOT_SHORT', 'One of these numbers was not on this bill');
    let left = back;
    const lots = from.flatMap((l) => { const qty = Math.min(left, l.qty); left -= qty; l.qty -= qty; return qty ? [{ lotId: l.lotId, qty }] : []; });
    await changeStock(tx, { workspaceId, packageId: r.item.packageId!, locationId: location!, kind: 'return', onHand: back, note: sale.invoice.number, sourceId: sale.id, lots });
  }
  const done = await tx.posReturn.create({ data: { tenantId: tenantId(), workspaceId, saleId, shiftId: shift.id, creditNoteId: note.id, totalPaise: note.totalPaise, refundPaise, refundMode: refundPaise ? input.refundMode : null, createdById: auth().userId, items: rows.map((r) => ({ itemId: r.item.id, name: r.item.name, qty: r.qty, toStock: r.toStock })) } });
  return { id: done.id, number: note.number, totalPaise: note.totalPaise, refundPaise };
}

/** Everything a printed receipt and the return screen need. The device makes the same from its own cart when it is offline. */
export async function receiptOf(tx: Tx, where: { id: string; workspaceId: string; createdById?: string }) {
  const s = await tx.posSale.findFirst({ where, include: { items: { orderBy: { position: 'asc' }, include: { package: { select: { lotKind: true } } } }, counter: true, invoice: { include: { items: { orderBy: { position: 'asc' } } } }, returns: { orderBy: { createdAt: 'asc' } } } });
  if (!s) return null;
  const inv = s.invoice, [customer, cashier, back] = await Promise.all([
    tx.customer.findUniqueOrThrow({ where: { id: inv.customerId }, select: { isWalkIn: true, mobile: true } }), tx.user.findUnique({ where: { id: s.createdById }, select: { name: true } }), tx.creditNote.findMany({ where: { id: { in: s.returns.map((r) => r.creditNoteId) } }, select: { id: true, number: true } }),
  ]);
  const lines = s.items.map((i) => ({ unitPaise: i.unitPaise, qty: i.qty, offPaise: i.offPaise, gstBp: 0 })), share = shareOff(lines, s.billOffPaise), shelfPaise = lines.reduce((n, l) => n + l.qty * l.unitPaise, 0);
  return {
    id: s.id, number: inv.number!, soldAt: s.soldAt, seller: inv.seller as { legalName: string; address: string; gstin: string | null; phone: string | null }, counter: { name: s.counter.name, paper: s.counter.paper, footer: s.counter.footer }, cashier: cashier?.name ?? '',
    customer: customer.isWalkIn && !inv.customerName ? null : { name: inv.customerName, mobile: customer.isWalkIn ? null : customer.mobile, gstin: inv.customerGstin, address: inv.customerAddress },
    lines: s.items.map((i, k) => ({ id: i.id, name: i.name, qty: i.qty, returnedQty: i.returnedQty, unitPaise: i.unitPaise, offPaise: i.offPaise, serials: i.serials, serial: i.package?.lotKind === 'serial', hsnSac: inv.items[k]?.hsnSac ?? null })),
    shelfPaise, offPaise: lines.reduce((n, l, k) => n + l.offPaise + share[k], 0), byRate: gstByRate(inv.items, inv.items), roundOffPaise: inv.roundOffPaise, totalPaise: inv.totalPaise,
    paid: (Object.keys(POS_MODES) as PosMode[]).map((mode) => ({ mode, amountPaise: s[`${mode}Paise`] })).filter((p) => p.amountPaise), changePaise: Math.max(0, s.givenPaise - s.cashPaise), duePaise: Math.max(0, inv.duePaise),
    returns: s.returns.map((r) => ({ number: back.find((b) => b.id === r.creditNoteId)?.number ?? '', at: r.createdAt, totalPaise: r.totalPaise, refundPaise: r.refundPaise, refundMode: r.refundMode, items: r.items as unknown as { name: string; qty: number }[] })),
    flags: s.flags, flagNote: s.flagNote, checked: !!s.checkedAt, invoiceId: inv.id,
  };
}

/** The money of one shift, always counted from its sales, so a sale that arrives late is in it too. */
export async function shiftReport(tx: Tx, s: PosShift & { counter: PosCounter }) {
  const where = { shiftId: s.id };
  const [sums, billed, back, moves, returned, people, flagged] = await Promise.all([
    tx.posSale.aggregate({ where, _count: true, _sum: { cashPaise: true, upiPaise: true, cardPaise: true, bankPaise: true } }), tx.invoice.aggregate({ where: { posSale: { shiftId: s.id } }, _sum: { totalPaise: true } }),
    tx.posReturn.groupBy({ by: ['refundMode'], where, _sum: { refundPaise: true } }), tx.posCashMove.findMany({ where, orderBy: { createdAt: 'asc' } }), tx.posReturn.aggregate({ where, _count: true, _sum: { totalPaise: true } }),
    tx.user.findMany({ where: { id: { in: [s.openedById, s.closedById ?? ''] } }, select: { id: true, name: true } }), tx.posSale.count({ where: { ...where, flags: { isEmpty: false }, checkedAt: null } }),
  ]);
  const sum = (k: 'in' | 'out') => moves.filter((m) => m.kind === k).reduce((n, m) => n + m.amountPaise, 0), who = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;
  const taken = Object.fromEntries((Object.keys(POS_MODES) as PosMode[]).map((m) => [m, sums._sum[`${m}Paise`] ?? 0])) as Record<PosMode, number>;
  const paidBack = Object.fromEntries((Object.keys(POS_MODES) as PosMode[]).map((m) => [m, back.find((b) => b.refundMode === m)?._sum.refundPaise ?? 0])) as Record<PosMode, number>;
  const inPaise = sum('in'), outPaise = sum('out'), totalPaise = billed._sum.totalPaise ?? 0;
  return {
    id: s.id, status: s.status, counter: { id: s.counter.id, name: s.counter.name, paper: s.counter.paper }, openedAt: s.openedAt, openedBy: who(s.openedById), closedAt: s.closedAt, closedBy: who(s.closedById), note: s.note,
    bills: sums._count, billedPaise: totalPaise, taken, laterPaise: totalPaise - Object.values(taken).reduce((a, b) => a + b, 0), returns: returned._count, returnedPaise: returned._sum.totalPaise ?? 0, paidBack,
    openingPaise: s.openingPaise, inPaise, outPaise, moves: moves.map((m) => ({ id: m.id, kind: m.kind, amountPaise: m.amountPaise, reason: m.reason, at: m.createdAt })),
    drawerPaise: drawerPaise({ openingPaise: s.openingPaise, cashPaise: taken.cash, cashBackPaise: paidBack.cash, inPaise, outPaise }), countedPaise: s.countedPaise, expectedPaise: s.expectedPaise, flagged,
  };
}
