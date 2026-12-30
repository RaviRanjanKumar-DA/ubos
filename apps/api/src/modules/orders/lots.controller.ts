import { z } from 'zod';
import { EXPIRY_WARN_DAYS, freshness, lotCode } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { addLots, LotCode, LotDates, lockLots, lotsAt, LotsIn, today } from './lots';

const VIEW = 'inventory.view', MANAGE = 'inventory.manage';
const Id = z.string().uuid();
const ListQ = z.object({ view: z.enum(['stock', 'soon', 'expired', 'all']).default('stock'), q: z.string().trim().max(60).default('') }).strict();
const AtQ = z.object({ packageId: Id, locationId: Id }).strict();
const Assign = z.object({ packageId: Id, locationId: Id, lots: LotsIn }).strict().refine((a) => a.lots.length, 'Give at least one number');
const Edit = LotDates.extend({ code: LotCode }).strict().refine((l) => !l.mfgOn || !l.expiresOn || l.expiresOn >= l.mfgOn, 'It cannot expire before it was made');

/** Batches, serial numbers and expiry dates (8.23): what is where, what ends soon, and where one number came from and went to. */
export class LotsController {
  constructor(private db: DbService) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }
  private async lot(tx: Tx, id: string) {
    const l = Id.safeParse(id).success ? await tx.stockLot.findFirst({ where: { id, workspaceId: this.ws() } }) : null;
    if (!l) throw new NotFoundException({ code: 'LOT_NOT_FOUND', message: 'This number is not in this business line' });
    return l;
  }

  list(q: unknown) {
    const f = parse(ListQ, q), workspaceId = this.ws(), day = today();
    return this.db.tenant(async (tx) => {
      const products = await tx.package.findMany({ where: { workspaceId, lotKind: { not: 'none' } }, select: { id: true, name: true, unit: true, lotKind: true, expiryWarnDays: true, trackStock: true } });
      const byId = new Map(products.map((p) => [p.id, p])), locations = new Map((await tx.stockLocation.findMany({ where: { workspaceId }, select: { id: true, name: true } })).map((l) => [l.id, l.name]));
      const has = { contains: f.q, mode: 'insensitive' as const }, far = new Date(Date.parse(day) + Math.max(EXPIRY_WARN_DAYS, ...products.map((p) => p.expiryWarnDays ?? 0)) * 86_400_000).toISOString().slice(0, 10);
      const where: Prisma.StockLotWhereInput = {
        workspaceId, packageId: { in: products.map((p) => p.id) }, ...(f.view === 'all' ? {} : { levels: { some: { qty: { gt: 0 } } } }),
        ...(f.view === 'soon' ? { expiresOn: { gte: day, lte: far } } : f.view === 'expired' ? { expiresOn: { lt: day } } : {}),
        ...(f.q ? { OR: [{ code: has }, { packageId: { in: products.filter((p) => p.name.toLowerCase().includes(f.q.toLowerCase())).map((p) => p.id) } }] } : {}),
      };
      const rows = (await tx.stockLot.findMany({ where, orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { code: 'asc' }], take: 501, include: { levels: { where: { qty: { gt: 0 } } } } })).map((l) => {
        const p = byId.get(l.packageId)!;
        return { id: l.id, code: l.code, packageId: p.id, product: p.name, unit: p.unit, lotKind: p.lotKind, mfgOn: l.mfgOn, expiresOn: l.expiresOn, state: freshness(l.expiresOn, day, p.expiryWarnDays), qty: l.levels.reduce((n, x) => n + x.qty, 0), at: l.levels.map((x) => ({ locationId: x.locationId, location: locations.get(x.locationId) ?? '', qty: x.qty })) };
      }).filter((l) => f.view !== 'soon' || l.state === 'soon');
      // Pieces nobody gave a number yet.
      const [levels, known] = await Promise.all([
        tx.stockLevel.findMany({ where: { packageId: { in: products.map((p) => p.id) }, onHand: { gt: 0 } }, select: { packageId: true, locationId: true, onHand: true } }),
        tx.stockLotLevel.groupBy({ by: ['packageId', 'locationId'], where: { packageId: { in: products.map((p) => p.id) } }, _sum: { qty: true } }),
      ]);
      const loose = levels.map((l) => ({ packageId: l.packageId, product: byId.get(l.packageId)!.name, lotKind: byId.get(l.packageId)!.lotKind, locationId: l.locationId, location: locations.get(l.locationId) ?? '', qty: l.onHand - (known.find((k) => k.packageId === l.packageId && k.locationId === l.locationId)?._sum.qty ?? 0) })).filter((l) => l.qty > 0);
      return { today: day, products: products.length, rows: rows.slice(0, 500), more: rows.length > 500, loose, canManage: !!auth().permissions[MANAGE] };
    });
  }

  at(q: unknown) {
    const f = parse(AtQ, q), workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      if (!(await tx.package.count({ where: { id: f.packageId, workspaceId } }))) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'A product is not in this business line' });
      const [lots, level] = [await lotsAt(tx, f.packageId, f.locationId), await tx.stockLevel.findFirst({ where: { packageId: f.packageId, locationId: f.locationId } })];
      return { today: today(), lots: lots.sort((a, b) => (a.expiresOn ?? '9').localeCompare(b.expiresOn ?? '9') || a.code.localeCompare(b.code)), loose: (level?.onHand ?? 0) - lots.reduce((n, l) => n + l.qty, 0) };
    });
  }

  /** One number from the day it came to where it went. Customer and supplier only for whoever may see them. */
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const l = await this.lot(tx, id), a = auth(), can = a.permissions;
      const [p, moves] = await Promise.all([
        tx.package.findUniqueOrThrow({ where: { id: l.packageId }, select: { name: true, unit: true, lotKind: true, expiryWarnDays: true } }),
        tx.stockLotMove.findMany({ where: { lotId: id }, orderBy: { createdAt: 'desc' }, take: 300 }),
      ]);
      const ids = (k: 'orderId' | 'sourceId' | 'locationId' | 'userId') => [...new Set(moves.map((m) => m[k]).filter((x): x is string => !!x))];
      const [orders, bills, places, users] = await Promise.all([
        can['crm.order.view'] && a.features.has('svc.orders') && ids('orderId').length ? tx.salesOrder.findMany({ where: { id: { in: ids('orderId') }, lead: await scopeFilter(tx, 'crm.order.view') }, select: { id: true, number: true, lead: { select: { customer: { select: { name: true } } } } } }) : [],
        can['purchase.view'] && a.features.has('svc.purchases') && ids('sourceId').length ? tx.purchaseBill.findMany({ where: { id: { in: ids('sourceId') } }, select: { id: true, number: true, supplier: { select: { name: true } } } }) : [],
        tx.stockLocation.findMany({ where: { id: { in: ids('locationId') } }, select: { id: true, name: true } }),
        tx.user.findMany({ where: { id: { in: ids('userId') } }, select: { id: true, name: true } }),
      ]);
      return {
        id: l.id, code: l.code, product: p.name, unit: p.unit, lotKind: p.lotKind, mfgOn: l.mfgOn, expiresOn: l.expiresOn, state: freshness(l.expiresOn, today(), p.expiryWarnDays), canManage: !!can[MANAGE],
        moves: moves.map((m) => {
          const o = orders.find((x) => x.id === m.orderId), b = bills.find((x) => x.id === m.sourceId);
          return { id: m.id, kind: m.kind, qty: m.qty, at: m.createdAt, location: places.find((x) => x.id === m.locationId)?.name ?? '', by: users.find((x) => x.id === m.userId)?.name ?? '', order: o ? { id: o.id, number: o.number, customer: o.lead.customer.name } : null, bill: b ? { id: b.id, number: b.number, supplier: b.supplier.name } : null, note: m.orderId && !o ? null : m.note };
        }),
      };
    });
  }

  /** Numbers for pieces that are in stock without one. The stock itself stays as it is. */
  assign(body: unknown) {
    const input = parse(Assign, body), workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const p = await tx.package.findFirst({ where: { id: input.packageId, workspaceId }, select: { name: true, lotKind: true } });
      if (!p || p.lotKind === 'none') throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'This product has no batch or serial numbers' });
      await lockLots(tx, input.packageId); // first the numbers, then the stock, as in changeStock
      const [level] = await tx.$queryRaw<{ onHand: number }[]>`SELECT "onHand" FROM "StockLevel" WHERE "packageId" = ${input.packageId} AND "locationId" = ${input.locationId} FOR UPDATE`;
      const loose = Number(level?.onHand ?? 0) - (await lotsAt(tx, input.packageId, input.locationId)).reduce((n, l) => n + l.qty, 0);
      await addLots(tx, { workspaceId, packageId: input.packageId, locationId: input.locationId, kind: 'assign', lotsIn: input.lots }, p, loose);
      await this.db.audit(tx, { workspaceId, entity: 'package', entityId: input.packageId, action: 'inventory.lots_assigned', newValue: { numbers: input.lots.slice(0, 50).map((l) => lotCode(l.code)), pieces: input.lots.reduce((n, l) => n + l.qty, 0) } });
      return { ok: true };
    });
  }

  edit(id: string, body: unknown) {
    const input = parse(Edit, body), data = { ...input, code: lotCode(input.code) };
    return this.db.tenant(async (tx) => {
      const l = await this.lot(tx, id);
      await tx.stockLot.update({ where: { id }, data });
      await this.db.audit(tx, { workspaceId: l.workspaceId, entity: 'stock_lot', entityId: id, action: 'inventory.lot_changed', oldValue: { code: l.code, mfgOn: l.mfgOn, expiresOn: l.expiresOn }, newValue: data });
      return { ok: true };
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'DUPLICATE', message: 'This product already has that number' }); throw e; });
  }
}

export const LotsRoutes = controller({ prefix: 'api/v1/inventory/lots', feature: 'svc.lots', create: (get) => new LotsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('at', { perm: VIEW }, (req) => c.at(query(req)));
  r.post('assign', { perm: MANAGE, status: 200 }, (req) => c.assign(req.body));
  r.get(':id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.put(':id', { perm: MANAGE }, (req) => c.edit(param(req, 'id'), req.body));
});
