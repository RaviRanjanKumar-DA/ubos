import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { availableQty, isLowStock, LOT_KINDS, toCsv } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { LotsIn, LotsOut, lotsAt } from './lots';
import { changeStock } from './stock';
import { controller, param, query } from '../../http/router';

const VIEW = 'inventory.view', MANAGE = 'inventory.manage';
const id = z.string().uuid();
const Location = z.object({ name: z.string().trim().min(2).max(80), code: z.string().trim().max(20).regex(/^[A-Za-z0-9_-]*$/, 'Letters, digits, - and _').nullable().optional(), address: z.string().trim().max(500).nullable().optional(), isDefault: z.boolean().optional(), isArchived: z.boolean().optional() }).strict();
const Note = z.string().trim().max(500).nullable().optional();
const Receive = z.object({ locationId: id, items: z.array(z.object({ packageId: id, qty: z.number().int().min(1).max(1_000_000), lots: LotsIn }).strict()).min(1).max(200), reference: z.string().trim().max(80).nullable().optional(), note: Note }).strict();
const Adjust = z.object({ locationId: id, packageId: id, lotId: id.nullable().optional(), countedQty: z.number().int().min(0).max(10_000_000), reason: z.string().trim().min(3).max(500) }).strict();
const Transfer = z.object({ fromLocationId: id, toLocationId: id, packageId: id, qty: z.number().int().min(1).max(1_000_000), lots: LotsOut, note: Note }).strict().refine((t) => t.fromLocationId !== t.toLocationId, { message: 'Choose two different locations', path: ['toLocationId'] });
const ProductStock = z.object({ trackStock: z.boolean().optional(), reorderLevel: z.number().int().min(0).max(10_000_000).nullable().optional(), lotKind: z.enum(LOT_KINDS).optional(), expiryWarnDays: z.number().int().min(1).max(365).nullable().optional() }).strict();
const StockQ = z.object({ locationId: id.optional(), q: z.string().trim().max(80).optional(), low: z.enum(['1', '0']).optional(), all: z.enum(['1', '0']).optional() }).strict();
const MovesQ = z.object({ packageId: id.optional(), locationId: id.optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).strict();

/** Stock locations, stock per product and location, receiving, counts, transfers and the stock ledger (6.11). */
export class InventoryController {
  constructor(private db: DbService) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }
  private async loc(tx: Tx, ws: string, locationId: string) {
    const l = await tx.stockLocation.findFirst({ where: { id: locationId, workspaceId: ws, isArchived: false } });
    if (!l) throw new BadRequestException({ code: 'LOCATION_NOT_FOUND', message: 'Choose a stock location of this business line' });
    return l;
  }
  private async product(tx: Tx, ws: string, packageId: string, mustTrack = true) {
    const p = await tx.package.findFirst({ where: { id: packageId, workspaceId: ws, isArchived: false } });
    if (!p) throw new BadRequestException({ code: 'PRODUCT_NOT_FOUND', message: 'A product is not in this business line' });
    if (mustTrack && !p.trackStock) throw new BadRequestException({ code: 'NOT_TRACKED', message: `Stock is not counted for ${p.name}. Switch on “Count stock” for it first.` });
    return p;
  }

  /** Locations are needed to confirm orders, so anyone who works on leads may list them. */
  locations() {
    const ws = this.ws();
    return this.db.tenant((tx) => tx.stockLocation.findMany({ where: { workspaceId: ws }, orderBy: [{ isArchived: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }] }));
  }

  addLocation(body: unknown) {
    const input = parse(Location, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      if (await tx.stockLocation.findFirst({ where: { workspaceId: ws, name: input.name } })) throw new BadRequestException({ code: 'DUPLICATE', message: 'A location with this name exists' });
      const first = !(await tx.stockLocation.count({ where: { workspaceId: ws, isArchived: false } }));
      if (input.isDefault || first) await tx.stockLocation.updateMany({ where: { workspaceId: ws }, data: { isDefault: false } });
      const l = await tx.stockLocation.create({ data: { tenantId: tenantId(), workspaceId: ws, name: input.name, code: input.code ?? null, address: input.address ?? null, isDefault: input.isDefault || first } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'stock_location', entityId: l.id, action: 'inventory.location_added', newValue: { name: l.name } });
      return l;
    });
  }

  editLocation(locationId: string, body: unknown) {
    const input = parsePatch(Location.partial(), body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const l = id.safeParse(locationId).success ? await tx.stockLocation.findFirst({ where: { id: locationId, workspaceId: ws } }) : null;
      if (!l) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Location not found' });
      if (input.isArchived) {
        const held = await tx.stockLevel.findFirst({ where: { locationId: l.id, OR: [{ onHand: { gt: 0 } }, { reserved: { gt: 0 } }] } });
        if (held) throw new BadRequestException({ code: 'HAS_STOCK', message: 'Move or count out the stock in this location before archiving it' });
        const till = await tx.posCounter.findFirst({ where: { locationId: l.id, isArchived: false }, select: { name: true } });
        if (till) throw new BadRequestException({ code: 'HAS_COUNTER', message: `The shop counter ${till.name} sells from this location` });
        const open = await tx.salesOrder.findFirst({ where: { locationId: l.id, status: { in: ['draft', 'confirmed', 'partially_dispatched'] } }, select: { number: true } });
        if (open) throw new BadRequestException({ code: 'HAS_ORDERS', message: `Order ${open.number} is sent from this location` });
      }
      if (input.name && input.name !== l.name && await tx.stockLocation.findFirst({ where: { workspaceId: ws, name: input.name } })) throw new BadRequestException({ code: 'DUPLICATE', message: 'A location with this name exists' });
      if (input.isDefault) await tx.stockLocation.updateMany({ where: { workspaceId: ws }, data: { isDefault: false } });
      const u = await tx.stockLocation.update({ where: { id: l.id }, data: { ...input, isDefault: input.isArchived ? false : input.isDefault ?? l.isDefault } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'stock_location', entityId: l.id, action: 'inventory.location_changed', oldValue: { name: l.name, isArchived: l.isArchived }, newValue: input });
      return u;
    });
  }

  private async stockRows(tx: Tx, ws: string, q: z.infer<typeof StockQ>) {
    const products = await tx.package.findMany({ where: { workspaceId: ws, isArchived: false, ...(q.all === '1' ? {} : { trackStock: true }), ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }] } : {}) }, orderBy: { name: 'asc' }, take: 1000, select: { id: true, name: true, code: true, unit: true, trackStock: true, reorderLevel: true, lotKind: true, expiryWarnDays: true } });
    const locs = await tx.stockLocation.findMany({ where: { workspaceId: ws, isArchived: false, ...(q.locationId ? { id: q.locationId } : {}) }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true } });
    const levels = await tx.stockLevel.findMany({ where: { workspaceId: ws, packageId: { in: products.map((p) => p.id) }, locationId: { in: locs.map((l) => l.id) } } });
    const rows = products.map((p) => {
      const at = locs.map((l) => { const s = levels.find((x) => x.packageId === p.id && x.locationId === l.id) ?? { onHand: 0, reserved: 0 }; return { locationId: l.id, onHand: s.onHand, reserved: s.reserved, available: availableQty(s), low: p.trackStock && isLowStock(s, p.reorderLevel) }; });
      const total = { onHand: at.reduce((n, x) => n + x.onHand, 0), reserved: at.reduce((n, x) => n + x.reserved, 0) };
      return { ...p, locations: at, onHand: total.onHand, reserved: total.reserved, available: availableQty(total), low: at.some((x) => x.low) };
    });
    return { locations: locs, rows: q.low === '1' ? rows.filter((r) => r.low) : rows };
  }

  stock(query: unknown) {
    const q = parse(StockQ, query);
    const ws = this.ws();
    return this.db.tenant(async (tx) => ({ ...(await this.stockRows(tx, ws, q)), canManage: !!auth().permissions[MANAGE] }));
  }

  async csv(query: unknown) {
    const q = parse(StockQ, query);
    const ws = this.ws();
    const { locations, rows } = await this.db.tenant((tx) => this.stockRows(tx, ws, q));
    const out: (string | number | null)[][] = [['Product', 'Code', 'Unit', 'Reorder level', ...locations.flatMap((l) => [`${l.name} on hand`, `${l.name} reserved`]), 'Available', 'Low']];
    for (const r of rows) out.push([r.name, r.code, r.unit, r.reorderLevel, ...r.locations.flatMap((l) => [l.onHand, l.reserved]), r.available, r.low ? 'yes' : '']);
    return '﻿' + toCsv(out as never);
  }

  productStock(packageId: string, body: unknown) {
    const input = parse(ProductStock, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      if (!id.safeParse(packageId).success) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found' });
      const p = await this.product(tx, ws, packageId, false);
      if (input.trackStock === false && p.trackStock) {
        const held = await tx.stockLevel.findFirst({ where: { packageId: p.id, OR: [{ onHand: { gt: 0 } }, { reserved: { gt: 0 } }] } });
        if (held) throw new BadRequestException({ code: 'HAS_STOCK', message: 'Count this product down to zero (and finish its orders) before you stop counting it' });
      }
      if (input.lotKind && input.lotKind !== p.lotKind) {
        const counted = input.trackStock ?? p.trackStock, numbered = p.lotKind !== 'none' && await tx.stockLotLevel.count({ where: { packageId: p.id, qty: { gt: 0 } } });
        if (input.lotKind !== 'none' && !auth().features.has('svc.lots')) throw new BadRequestException({ code: 'NOT_IN_PLAN', message: 'Batch and serial numbers are not part of your plan' });
        if (input.lotKind !== 'none' && !counted) throw new BadRequestException({ code: 'NOT_TRACKED', message: `Stock is not counted for ${p.name}. Switch on “Count stock” for it first.` });
        if (input.lotKind !== 'none' && numbered) throw new BadRequestException({ code: 'HAS_LOTS', message: 'Switch the numbers off first. The pieces in stock then have no number until you give them new ones.' });
        // Without numbers nothing keeps them in step any more, so what they said about today's stock is dropped. Their history stays.
        if (input.lotKind === 'none') await tx.stockLotLevel.deleteMany({ where: { packageId: p.id } });
      }
      const u = await tx.package.update({ where: { id: p.id }, data: input, select: { id: true, name: true, trackStock: true, reorderLevel: true, lotKind: true, expiryWarnDays: true } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'package', entityId: p.id, action: 'inventory.product_settings', oldValue: { trackStock: p.trackStock, reorderLevel: p.reorderLevel, lotKind: p.lotKind, expiryWarnDays: p.expiryWarnDays }, newValue: input });
      return u;
    });
  }

  receive(body: unknown) {
    const input = parse(Receive, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const l = await this.loc(tx, ws, input.locationId);
      const note = [input.reference ? `Ref ${input.reference}` : null, input.note].filter(Boolean).join(' · ') || null;
      const out = [];
      for (const i of input.items) {
        const p = await this.product(tx, ws, i.packageId);
        if (i.lots.length && p.lotKind === 'none') throw new BadRequestException({ code: 'NO_LOTS', message: `${p.name} has no batch or serial numbers. Switch them on for it first.` });
        out.push({ packageId: i.packageId, ...(await changeStock(tx, { workspaceId: ws, packageId: i.packageId, locationId: l.id, kind: 'receive', onHand: i.qty, note, lotsIn: i.lots })) });
      }
      await this.db.audit(tx, { workspaceId: ws, entity: 'stock_location', entityId: l.id, action: 'inventory.received', newValue: { lines: input.items.length, units: input.items.reduce((n, i) => n + i.qty, 0), reference: input.reference ?? null } });
      return { ok: true, levels: out };
    });
  }

  /** A stock count: the counted number replaces what the system had; the difference goes to the ledger with the reason. With batches one batch is counted at a time, or the pieces without a number. */
  adjust(body: unknown) {
    const input = parse(Adjust, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const l = await this.loc(tx, ws, input.locationId);
      const p = await this.product(tx, ws, input.packageId);
      const now = await tx.stockLevel.findUnique({ where: { tenantId_packageId_locationId: { tenantId: tenantId(), packageId: input.packageId, locationId: l.id } } });
      const lots = p.lotKind === 'none' ? [] : await lotsAt(tx, input.packageId, l.id), lot = lots.find((x) => x.lotId === input.lotId);
      if (input.lotId && !lot && !(await tx.stockLot.count({ where: { id: input.lotId, packageId: p.id } }))) throw new NotFoundException({ code: 'LOT_NOT_FOUND', message: 'This number does not belong to the product' });
      const had = input.lotId ? lot?.qty ?? 0 : (now?.onHand ?? 0) - lots.reduce((n, x) => n + x.qty, 0);
      const delta = input.countedQty - had;
      if (!delta) return { ok: true, changed: 0 };
      if (now && now.onHand + delta < now.reserved) throw new BadRequestException({ code: 'BELOW_RESERVED', message: `${now.reserved} are held for confirmed orders. Cancel or dispatch those first.` });
      const after = await changeStock(tx, { workspaceId: ws, packageId: input.packageId, locationId: l.id, kind: 'adjust', onHand: delta, note: input.reason, ...(input.lotId ? { lots: [{ lotId: input.lotId, qty: Math.abs(delta) }] } : { looseOnly: p.lotKind !== 'none' }) });
      await this.db.audit(tx, { workspaceId: ws, entity: 'package', entityId: input.packageId, action: 'inventory.adjusted', newValue: { location: l.name, delta, reason: input.reason, ...(lot ? { number: lot.code } : {}) } });
      return { ok: true, changed: delta, ...after };
    });
  }

  transfer(body: unknown) {
    const input = parse(Transfer, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const from = await this.loc(tx, ws, input.fromLocationId), to = await this.loc(tx, ws, input.toLocationId);
      await this.product(tx, ws, input.packageId);
      const { lots } = await changeStock(tx, { workspaceId: ws, packageId: input.packageId, locationId: from.id, kind: 'transfer_out', onHand: -input.qty, lots: input.lots, note: [`To ${to.name}`, input.note].filter(Boolean).join(' · ') });
      await changeStock(tx, { workspaceId: ws, packageId: input.packageId, locationId: to.id, kind: 'transfer_in', onHand: input.qty, lots, note: [`From ${from.name}`, input.note].filter(Boolean).join(' · ') });
      await this.db.audit(tx, { workspaceId: ws, entity: 'package', entityId: input.packageId, action: 'inventory.transferred', newValue: { from: from.name, to: to.name, qty: input.qty } });
      return { ok: true };
    });
  }

  moves(query: unknown) {
    const q = parse(MovesQ, query);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.stockMove.findMany({ where: { workspaceId: ws, ...(q.packageId ? { packageId: q.packageId } : {}), ...(q.locationId ? { locationId: q.locationId } : {}) }, orderBy: { createdAt: 'desc' }, take: q.limit });
      const [products, locs, users, orders] = await Promise.all([
        tx.package.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.packageId))] } }, select: { id: true, name: true } }),
        tx.stockLocation.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.locationId))] } }, select: { id: true, name: true } }),
        tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true } }),
        tx.salesOrder.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.orderId).filter(Boolean) as string[])] } }, select: { id: true, number: true } }),
      ]);
      const n = (list: { id: string; name?: string; number?: string }[], k: string | null) => { const x = list.find((y) => y.id === k); return x ? x.name ?? x.number ?? null : null; };
      return rows.map((r) => ({ ...r, product: n(products, r.packageId), location: n(locs, r.locationId), user: n(users, r.userId), order: n(orders, r.orderId) }));
    });
  }
}

/** Routes of InventoryController (Express). */
export const InventoryRoutes = controller({ prefix: 'api/v1/inventory', feature: 'module.inventory', create: (get) => new InventoryController(get(DbService)) }, (r, c) => {
  r.get('locations', { perm: 'crm.lead.view' }, () => c.locations());
  r.post('locations', { perm: MANAGE }, (req) => c.addLocation(req.body));
  r.put('locations/:id', { perm: MANAGE }, (req) => c.editLocation(param(req, 'id'), req.body));
  r.get('stock', { perm: VIEW }, (req) => c.stock(query(req)));
  r.get('stock.csv', { perm: VIEW, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="stock.csv"', 'Cache-Control': 'no-store' } }, (req) => c.csv(query(req)));
  r.put('products/:id', { perm: MANAGE }, (req) => c.productStock(param(req, 'id'), req.body));
  r.post('receive', { perm: MANAGE }, (req) => c.receive(req.body));
  r.post('adjust', { perm: MANAGE }, (req) => c.adjust(req.body));
  r.post('transfer', { perm: MANAGE }, (req) => c.transfer(req.body));
  r.get('moves', { perm: VIEW }, (req) => c.moves(query(req)));
});
