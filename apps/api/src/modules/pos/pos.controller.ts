import { z } from 'zod';
import { financialYear, isVpa, normalizeMobile, POS_LIMITS, POS_MODES, POS_PAPERS, shelfPrice, shopBarcode, shopBarcodeNumber, type PosMode, type PosPaper, type PriceTier } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import type { PosCounter } from '@prisma/client';
import { auth, tenantId } from '../../common/context';
import { findCustomer } from '../../common/customers';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { CreditNotesController } from '../finance/credit-notes.controller';
import { Barcode, barcodeFree, Hsn } from '../sales.controller';
import { Device, deviceHash, receiptOf, ReturnIn, SaleIn, sell, shiftOf, shiftReport, takeBack } from './pos-core';

const SELL = 'pos.sell', RETURN = 'pos.return', MANAGE = 'pos.manage';
const Paise = z.number().int().min(0).max(1_000_000_000), Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), Id = z.string().uuid();
const Counter = z.object({
  name: z.string().trim().min(2).max(60), locationId: Id.nullable().default(null), paper: z.enum(Object.keys(POS_PAPERS) as [PosPaper, ...PosPaper[]]).default('80'), pricesWithGst: z.boolean().default(false),
  upiVpa: z.string().trim().max(130).refine(isVpa, 'A UPI ID looks like name@bank').nullable().default(null), footer: z.string().trim().max(300).nullable().default(null),
  maxDiscountPct: z.number().int().min(0).max(100).default(10), allowCredit: z.boolean().default(false), sellShort: z.boolean().default(false),
}).strict();
const Start = z.object({ device: Device }).strict(), Open = z.object({ device: Device, openingPaise: Paise.default(0) }).strict();
const Cash = z.object({ kind: z.enum(['in', 'out']), amountPaise: Paise.min(1), reason: z.string().trim().min(2).max(200) }).strict();
const Close = z.object({ countedPaise: Paise, note: z.string().trim().max(500).nullable().default(null) }).strict();
const SalesQ = z.object({ from: Day.optional(), to: Day.optional(), q: z.string().trim().max(60).default(''), view: z.enum(['all', 'check']).default('all'), shiftId: Id.optional() }).strict();
const RangeQ = z.object({ from: Day, to: Day }).strict();
const ProductIn = z.object({ barcode: Barcode.nullable().optional(), hsnSac: Hsn.nullable().optional() }).strict();
const Make = z.object({ ids: z.array(Id).min(1).max(500) }).strict();
const dayStart = (d: string) => new Date(`${d}T00:00:00+05:30`), dayEnd = (d: string) => new Date(dayStart(d).getTime() + 86_400_000);
const all = () => !!auth().permissions[MANAGE];

/** The shop counter (8.32): counters, shifts, sales, returns, barcodes and labels. */
export class PosController {
  constructor(private db: DbService, private notes: CreditNotesController) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }
  private async counter(tx: Tx, id: string) {
    const c = Id.safeParse(id).success ? await tx.posCounter.findFirst({ where: { id, workspaceId: this.ws() } }) : null;
    if (!c) throw new NotFoundException({ code: 'COUNTER_NOT_FOUND', message: 'Counter not found' });
    return c;
  }
  /** A shift belongs to who opened it; others need the right to manage. */
  private async shift(tx: Tx, id: string) {
    const s = await shiftOf(tx, this.ws(), Id.safeParse(id).success ? id : '');
    if (s.openedById !== auth().userId && !all()) throw new NotFoundException({ code: 'SHIFT_NOT_FOUND', message: 'Shift not found' });
    return s;
  }

  // ── Counters ──
  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const [counters, open, locations, seller] = await Promise.all([
        tx.posCounter.findMany({ where: { workspaceId: ws, ...(all() ? {} : { isArchived: false }) }, orderBy: [{ isArchived: 'asc' }, { createdAt: 'asc' }] }), tx.posShift.findMany({ where: { workspaceId: ws, status: 'open' }, select: { id: true, counterId: true, openedAt: true, openedById: true } }),
        tx.stockLocation.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true } }), tx.billingProfile.findUnique({ where: { workspaceId: ws }, select: { legalName: true } }),
      ]);
      const people = await tx.user.findMany({ where: { id: { in: open.map((o) => o.openedById) } }, select: { id: true, name: true } });
      return { ready: !!seller, canManage: all(), canReturn: !!auth().permissions[RETURN], locations, counters: counters.map((c) => { const o = open.find((x) => x.counterId === c.id); return { ...c, open: o ? { id: o.id, openedAt: o.openedAt, by: people.find((p) => p.id === o.openedById)?.name ?? '' } : null }; }) };
    });
  }
  private async place(tx: Tx, locationId: string | null | undefined) {
    if (locationId && !(await tx.stockLocation.findFirst({ where: { id: locationId, workspaceId: this.ws(), isArchived: false } }))) throw new BadRequestException({ code: 'LOCATION_NOT_FOUND', message: 'Choose a stock location of this business line' });
  }
  add(body: unknown) {
    const input = parse(Counter, body), workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      await this.place(tx, input.locationId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pos-counter:${tenantId()}`}))`;
      const [had, profiles] = await Promise.all([tx.posCounter.findMany({ select: { code: true } }), tx.billingProfile.findMany({ select: { invoicePrefix: true, creditPrefix: true, debitPrefix: true } })]);
      if (had.length >= 200) throw new BadRequestException({ code: 'TOO_MANY', message: 'At most 200 counters' });
      const taken = new Set([...had.map((c) => c.code), ...profiles.flatMap((p) => [p.invoicePrefix, p.creditPrefix, p.debitPrefix])]);
      let n = 1;
      while (taken.has(`C${n}`)) n++;
      const c = await tx.posCounter.create({ data: { ...input, tenantId: tenantId(), workspaceId, code: `C${n}` } });
      await this.db.audit(tx, { workspaceId, entity: 'pos_counter', entityId: c.id, action: 'pos.counter_added', newValue: { ...input, code: c.code } });
      return c;
    });
  }
  edit(id: string, body: unknown) {
    const input = parsePatch(Counter.partial().extend({ isArchived: z.boolean().optional() }), body);
    return this.db.tenant(async (tx) => {
      const c = await this.counter(tx, id);
      if (input.locationId !== c.locationId) await this.place(tx, input.locationId);
      if (input.isArchived && await tx.posShift.count({ where: { counterId: id, status: 'open' } })) throw new BadRequestException({ code: 'SHIFT_OPEN', message: 'Close the open shift first' });
      const u = await tx.posCounter.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'pos_counter', entityId: id, action: 'pos.counter_changed', oldValue: Object.fromEntries(Object.keys(input).map((k) => [k, c[k as keyof PosCounter]])), newValue: input });
      return u;
    });
  }

  // ── The device at the counter ──
  /** What the counter page keeps on the device, so that it can go on without internet. Nothing about customers is in it. */
  start(id: string, body: unknown) {
    const { device } = parse(Start, body);
    return this.db.tenant(async (tx) => {
      const c = await this.counter(tx, id);
      if (c.isArchived) throw new NotFoundException({ code: 'COUNTER_NOT_FOUND', message: 'Counter not found' });
      const fy = financialYear(new Date());
      const [seller, open, series, products, levels] = await Promise.all([
        tx.billingProfile.findUnique({ where: { workspaceId: c.workspaceId }, select: { legalName: true, address: true, gstin: true, phone: true } }), tx.posShift.findFirst({ where: { counterId: id, status: 'open' } }),
        tx.invoiceSeries.findUnique({ where: { tenantId_prefix_fy: { tenantId: tenantId(), prefix: c.code, fy } }, select: { next: true } }),
        tx.package.findMany({ where: { workspaceId: c.workspaceId, isArchived: false }, orderBy: { name: 'asc' }, take: POS_LIMITS.products, select: { id: true, name: true, code: true, barcode: true, category: true, unit: true, mrpPaise: true, offerPaise: true, priceTiers: true, gstRate: true, trackStock: true, lotKind: true, hsnSac: true } }),
        c.locationId ? tx.stockLevel.findMany({ where: { locationId: c.locationId, workspaceId: c.workspaceId }, select: { packageId: true, onHand: true, reserved: true } }) : [],
      ]);
      const by = open ? await tx.user.findUnique({ where: { id: open.openedById }, select: { name: true } }) : null, left = new Map(levels.map((l) => [l.packageId, l.onHand - l.reserved]));
      return {
        counter: { id: c.id, name: c.name, code: c.code, paper: c.paper, pricesWithGst: c.pricesWithGst, upiVpa: c.upiVpa, footer: c.footer, maxDiscountPct: c.maxDiscountPct, allowCredit: c.allowCredit, sellShort: c.sellShort },
        seller, cashier: auth().name, canManage: all(), canReturn: !!auth().permissions[RETURN],
        shift: open && { id: open.id, openedAt: open.openedAt, by: by?.name ?? '', mine: open.deviceKey === deviceHash(device), canTake: open.openedById === auth().userId || all() },
        series: { fy, next: series?.next ?? 1 },
        products: products.map(({ gstRate, priceTiers, ...p }) => ({ ...p, tiers: priceTiers as unknown as PriceTier[], gstBp: Math.round(Number(gstRate) * 100), left: c.locationId && p.trackStock ? left.get(p.id) ?? 0 : null })),
      };
    });
  }
  open(id: string, body: unknown) {
    const input = parse(Open, body);
    return this.db.tenant(async (tx) => {
      const c = await this.counter(tx, id);
      if (c.isArchived) throw new NotFoundException({ code: 'COUNTER_NOT_FOUND', message: 'Counter not found' });
      if (!(await tx.billingProfile.findUnique({ where: { workspaceId: c.workspaceId } }))) throw new BadRequestException({ code: 'NO_BILLING_PROFILE', message: 'Add your billing details first (Invoices → Billing details)' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pos-shift:${id}`}))`;
      if (await tx.posShift.count({ where: { counterId: id, status: 'open' } })) throw new ConflictException({ code: 'SHIFT_OPEN', message: 'This counter is already open' });
      const s = await tx.posShift.create({ data: { tenantId: tenantId(), workspaceId: c.workspaceId, counterId: id, deviceKey: deviceHash(input.device), openedById: auth().userId, openingPaise: input.openingPaise } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'pos_shift', entityId: s.id, action: 'pos.shift_opened', newValue: { counter: c.name, openingPaise: s.openingPaise } });
      return { id: s.id };
    });
  }
  /** The counter moves to another device, for example when the old one broke. */
  take(id: string, body: unknown) {
    const { device } = parse(Start, body);
    return this.db.tenant(async (tx) => {
      const s = await this.shift(tx, id);
      if (s.status !== 'open') throw new ConflictException({ code: 'SHIFT_CLOSED', message: 'This shift is closed. Open a new one.' });
      await tx.posShift.update({ where: { id }, data: { deviceKey: deviceHash(device) } });
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'pos_shift', entityId: id, action: 'pos.shift_moved', newValue: { counter: s.counter.name } });
      return { ok: true };
    });
  }
  cash(id: string, body: unknown) {
    const input = parse(Cash, body);
    return this.db.tenant(async (tx) => {
      const s = await this.shift(tx, id);
      if (s.status !== 'open') throw new ConflictException({ code: 'SHIFT_CLOSED', message: 'This shift is closed. Open a new one.' });
      const m = await tx.posCashMove.create({ data: { ...input, tenantId: tenantId(), shiftId: id, userId: auth().userId } });
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'pos_shift', entityId: id, action: `pos.cash_${input.kind}`, newValue: { amountPaise: m.amountPaise, reason: m.reason } });
      return { id: m.id };
    });
  }
  close(id: string, body: unknown) {
    const input = parse(Close, body);
    return this.db.tenant(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PosShift" WHERE "id" = ${id} FOR UPDATE`;
      const s = await this.shift(tx, id);
      if (s.status !== 'open') throw new ConflictException({ code: 'SHIFT_CLOSED', message: 'This shift is already closed' });
      const expectedPaise = (await shiftReport(tx, s)).drawerPaise;
      const u = await tx.posShift.update({ where: { id }, data: { status: 'closed', closedAt: new Date(), closedById: auth().userId, countedPaise: input.countedPaise, expectedPaise, note: input.note }, include: { counter: true } });
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'pos_shift', entityId: id, action: 'pos.shift_closed', newValue: { counter: s.counter.name, countedPaise: input.countedPaise, expectedPaise, note: input.note } });
      return shiftReport(tx, u);
    });
  }
  report(id: string) { return this.db.tenant(async (tx) => shiftReport(tx, await this.shift(tx, id))); }
  shifts() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.posShift.findMany({ where: { workspaceId: ws, ...(all() ? {} : { openedById: auth().userId }) }, orderBy: { openedAt: 'desc' }, take: 60, include: { counter: true } });
      const out = [];
      for (const s of rows) out.push(await shiftReport(tx, s));
      return out;
    });
  }

  // ── Sales ──
  sell(body: unknown) {
    const input = parse(SaleIn, body), ws = this.ws();
    return this.db.tenant((tx) => sell(this.db, tx, ws, input), { timeoutMs: 30_000 });
  }
  private mine(): { workspaceId: string; createdById?: string } { return { workspaceId: this.ws(), ...(all() || auth().permissions[RETURN] ? {} : { createdById: auth().userId }) }; }
  sales(q: unknown) {
    const f = parse(SalesQ, q);
    return this.db.tenant(async (tx) => {
      const where: Prisma.PosSaleWhereInput = {
        ...this.mine(), ...(f.shiftId ? { shiftId: f.shiftId } : {}), ...(f.view === 'check' ? { flags: { isEmpty: false }, checkedAt: null } : {}), ...(f.from || f.to ? { soldAt: { ...(f.from ? { gte: dayStart(f.from) } : {}), ...(f.to ? { lt: dayEnd(f.to) } : {}) } } : {}),
        ...(f.q ? { invoice: { OR: [{ number: { contains: f.q, mode: 'insensitive' } }, { customerName: { contains: f.q, mode: 'insensitive' } }, ...(f.q.replace(/\D/g, '').length === 10 ? [{ customer: { mobile: { endsWith: f.q.replace(/\D/g, '') } } }] : [])] } } : {}),
      };
      const rows = await tx.posSale.findMany({ where, orderBy: { soldAt: 'desc' }, take: 200, include: { invoice: { select: { number: true, customerName: true, totalPaise: true, duePaise: true } }, counter: { select: { name: true } }, returns: { select: { totalPaise: true } }, _count: { select: { items: true } } } });
      const people = await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } });
      return { canManage: all(), toCheck: await tx.posSale.count({ where: { ...this.mine(), flags: { isEmpty: false }, checkedAt: null } }), rows: rows.map((r) => ({ id: r.id, number: r.invoice.number, soldAt: r.soldAt, customer: r.invoice.customerName, totalPaise: r.invoice.totalPaise, duePaise: r.invoice.duePaise, returnedPaise: r.returns.reduce((n, x) => n + x.totalPaise, 0), counter: r.counter.name, cashier: people.find((p) => p.id === r.createdById)?.name ?? '', lines: r._count.items, offline: r.offline, flags: r.flags, checked: !!r.checkedAt })) };
    });
  }
  sale(id: string) {
    return this.db.tenant(async (tx) => {
      const r = Id.safeParse(id).success ? await receiptOf(tx, { id, ...this.mine() }) : null;
      if (!r) throw new NotFoundException({ code: 'SALE_NOT_FOUND', message: 'Sale not found' });
      return r;
    });
  }
  back(id: string, body: unknown) {
    const input = parse(ReturnIn, body), ws = this.ws();
    if (!Id.safeParse(id).success) throw new NotFoundException({ code: 'SALE_NOT_FOUND', message: 'Sale not found' });
    return this.db.tenant((tx) => takeBack(this.db, this.notes, tx, ws, id, input), { timeoutMs: 30_000 });
  }
  checked(id: string) {
    return this.db.tenant(async (tx) => {
      const n = await tx.posSale.updateMany({ where: { id, workspaceId: this.ws(), checkedAt: null }, data: { checkedAt: new Date(), checkedById: auth().userId } });
      if (!n.count) throw new NotFoundException({ code: 'SALE_NOT_FOUND', message: 'Sale not found' });
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'pos_sale', entityId: id, action: 'pos.sale_checked' });
      return { ok: true };
    });
  }
  /** The name behind a whole mobile number, and nothing else about the person. */
  customer(q: unknown) {
    const { mobile: raw } = parse(z.object({ mobile: z.string().max(20) }).strict(), q), mobile = normalizeMobile(raw);
    rateLimit(`pos-customer:${auth().userId}`, 40);
    if (!mobile) return Promise.resolve({ name: null });
    return this.db.tenant(async (tx) => ({ name: (await findCustomer(tx, { mobile }))?.customer.name ?? null }));
  }
  /** A scanned code that is no product: perhaps the serial or batch number of one. */
  lot(q: unknown) {
    const { code } = parse(z.object({ code: z.string().trim().min(1).max(60) }).strict(), q);
    return this.db.tenant(async (tx) => {
      const l = await tx.stockLot.findFirst({ where: { workspaceId: this.ws(), code: code.toUpperCase(), levels: { some: { qty: { gt: 0 } } } }, select: { packageId: true, code: true } });
      const p = l && await tx.package.findUnique({ where: { id: l.packageId }, select: { lotKind: true } });
      return { packageId: l?.packageId ?? null, serial: p?.lotKind === 'serial' ? l!.code : null };
    });
  }

  // ── What was sold ──
  summary(q: unknown) {
    const f = parse(RangeQ, q), ws = this.ws(), from = dayStart(f.from), to = dayEnd(f.to);
    if (to.getTime() - from.getTime() > 367 * 86_400_000 || to <= from) throw new BadRequestException({ code: 'BAD_RANGE', message: 'Choose at most one year' });
    return this.db.tenant(async (tx) => {
      const where = { workspaceId: ws, soldAt: { gte: from, lt: to } };
      const [sums, billed, back, people, products, days] = await Promise.all([
        tx.posSale.aggregate({ where, _count: true, _sum: { cashPaise: true, upiPaise: true, cardPaise: true, bankPaise: true } }), tx.invoice.aggregate({ where: { posSale: where }, _sum: { totalPaise: true } }),
        tx.posReturn.aggregate({ where: { workspaceId: ws, createdAt: { gte: from, lt: to } }, _count: true, _sum: { totalPaise: true, refundPaise: true } }),
        tx.$queryRaw<{ name: string; bills: number; paise: number }[]>`SELECT u."name", count(*)::int AS bills, sum(i."totalPaise")::float8 AS paise FROM "PosSale" s JOIN "Invoice" i ON i."id" = s."invoiceId" JOIN "User" u ON u."id" = s."createdById" WHERE s."tenantId" = ${tenantId()} AND s."workspaceId" = ${ws} AND s."soldAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') AND s."soldAt" < (${to}::timestamptz AT TIME ZONE 'UTC') GROUP BY u."id", u."name" ORDER BY 3 DESC LIMIT 50`,
        tx.$queryRaw<{ name: string; qty: number; paise: number }[]>`SELECT x."name", sum(x."qty" - x."returnedQty")::int AS qty, sum((x."qty" - x."returnedQty")::float8 * (x."unitPaise"::float8 - x."offPaise"::float8 / x."qty")) AS paise FROM "PosSaleItem" x JOIN "PosSale" s ON s."id" = x."saleId" WHERE s."tenantId" = ${tenantId()} AND s."workspaceId" = ${ws} AND s."soldAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') AND s."soldAt" < (${to}::timestamptz AT TIME ZONE 'UTC') GROUP BY x."name" HAVING sum(x."qty" - x."returnedQty") > 0 ORDER BY 3 DESC LIMIT 25`,
        tx.$queryRaw<{ day: string; bills: number; paise: number }[]>`SELECT to_char(s."soldAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day, count(*)::int AS bills, sum(i."totalPaise")::float8 AS paise FROM "PosSale" s JOIN "Invoice" i ON i."id" = s."invoiceId" WHERE s."tenantId" = ${tenantId()} AND s."workspaceId" = ${ws} AND s."soldAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') AND s."soldAt" < (${to}::timestamptz AT TIME ZONE 'UTC') GROUP BY 1 ORDER BY 1`,
      ]);
      const totalPaise = billed._sum.totalPaise ?? 0, taken = Object.fromEntries((Object.keys(POS_MODES) as PosMode[]).map((m) => [m, sums._sum[`${m}Paise`] ?? 0])) as Record<PosMode, number>;
      return { bills: sums._count, totalPaise, taken, laterPaise: totalPaise - Object.values(taken).reduce((a, b) => a + b, 0), returns: back._count, returnedPaise: back._sum.totalPaise ?? 0, people, products: products.map((p) => ({ ...p, paise: Math.round(p.paise) })), days };
    });
  }

  // ── Barcodes and labels ──
  products() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const [seller, rows, counter] = await Promise.all([tx.billingProfile.findUnique({ where: { workspaceId: ws }, select: { gstin: true, legalName: true } }), tx.package.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { name: 'asc' }, take: POS_LIMITS.products, select: { id: true, name: true, code: true, barcode: true, hsnSac: true, category: true, mrpPaise: true, offerPaise: true, gstRate: true } }), tx.posCounter.findFirst({ where: { workspaceId: ws, isArchived: false }, orderBy: { createdAt: 'asc' }, select: { pricesWithGst: true } })]);
      const o = { withGst: counter?.pricesWithGst ?? false, registered: !!seller?.gstin };
      return { shop: seller?.legalName ?? '', rows: rows.map(({ gstRate, ...p }) => { const gstBp = Math.round(Number(gstRate) * 100); return { ...p, gstBp, pricePaise: shelfPrice({ ...p, gstBp }, o), mrpShelfPaise: shelfPrice({ ...p, offerPaise: null, gstBp }, o) }; }) };
    });
  }
  product(id: string, body: unknown) {
    const input = parse(ProductIn, body), ws = this.ws();
    return this.db.tenant(async (tx) => {
      const p = await tx.package.findFirst({ where: { id, workspaceId: ws } });
      if (!p) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'Product not found' });
      await barcodeFree(tx, ws, input.barcode, id);
      await tx.package.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: ws, entity: 'product', entityId: id, action: 'product.updated', oldValue: { barcode: p.barcode, hsnSac: p.hsnSac }, newValue: input });
      return { ok: true };
    });
  }
  /** Gives products without a barcode one of the shop's own. */
  makeCodes(body: unknown) {
    const { ids } = parse(Make, body), ws = this.ws();
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pos-barcode:${ws}`}))`;
      const [without, own] = await Promise.all([tx.package.findMany({ where: { id: { in: ids }, workspaceId: ws, barcode: null }, select: { id: true } }), tx.package.findMany({ where: { workspaceId: ws, barcode: { startsWith: '20' } }, select: { barcode: true } })]);
      let n = own.reduce((m, p) => Math.max(m, shopBarcodeNumber(p.barcode!) ?? 0), 0);
      for (const p of without) await tx.package.update({ where: { id: p.id }, data: { barcode: shopBarcode(++n) } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'workspace', entityId: ws, action: 'pos.barcodes_made', newValue: { count: without.length } });
      return { made: without.length };
    });
  }
}

/** Routes of PosController (Express). */
export const PosRoutes = controller({ prefix: 'api/v1/pos', feature: 'svc.pos', create: (get) => { const db = get(DbService); return new PosController(db, new CreditNotesController(db)); } }, (r, c) => {
  r.get('counters', { perm: SELL }, () => c.list());
  r.post('counters', { perm: MANAGE }, (req) => c.add(req.body));
  r.patch('counters/:id', { perm: MANAGE }, (req) => c.edit(param(req, 'id'), req.body));
  r.post('counters/:id/start', { perm: SELL, status: 200 }, (req) => c.start(param(req, 'id'), req.body));
  r.post('counters/:id/open', { perm: SELL }, (req) => c.open(param(req, 'id'), req.body));
  r.get('shifts', { perm: SELL }, () => c.shifts());
  r.get('shifts/:id', { perm: SELL }, (req) => c.report(param(req, 'id')));
  r.post('shifts/:id/take', { perm: SELL, status: 200 }, (req) => c.take(param(req, 'id'), req.body));
  r.post('shifts/:id/cash', { perm: SELL }, (req) => c.cash(param(req, 'id'), req.body));
  r.post('shifts/:id/close', { perm: SELL, status: 200 }, (req) => c.close(param(req, 'id'), req.body));
  r.get('sales', { perm: SELL }, (req) => c.sales(query(req)));
  r.post('sales', { perm: SELL }, (req) => c.sell(req.body));
  r.get('sales/:id', { perm: SELL }, (req) => c.sale(param(req, 'id')));
  r.post('sales/:id/return', { perm: RETURN }, (req) => c.back(param(req, 'id'), req.body));
  r.post('sales/:id/checked', { perm: MANAGE, status: 200 }, (req) => c.checked(param(req, 'id')));
  r.get('customer', { perm: SELL }, (req) => c.customer(query(req)));
  r.get('lot', { perm: SELL }, (req) => c.lot(query(req)));
  r.get('summary', { perm: MANAGE }, (req) => c.summary(query(req)));
  r.get('products', { perm: MANAGE }, () => c.products());
  r.patch('products/:id', { perm: MANAGE }, (req) => c.product(param(req, 'id'), req.body));
  r.post('products/barcodes', { perm: MANAGE, status: 200 }, (req) => c.makeCodes(req.body));
});
