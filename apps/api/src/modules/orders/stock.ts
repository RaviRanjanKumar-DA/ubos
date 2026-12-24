import { BadRequestException } from '../../http/exceptions';
import { availableQty, isLowStock, resolvePermissions, type DataScope, type RoleAssignment, type StockMoveKind, type PermissionKey } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { notify } from '../../common/notify';
import { lockLots, moveLots, type LotChange } from './lots';

export interface StockChange extends LotChange {
  workspaceId: string; packageId: string; locationId: string; kind: StockMoveKind;
  onHand?: number; reserved?: number; // signed changes
  orderId?: string | null; dispatchId?: string | null; note?: string | null;
}

/**
 * Changes one product's stock in one location in a single guarded statement: on hand and reserved never go below
 * zero and reserved never exceeds on hand, even when two people confirm or dispatch at the same moment. Every change
 * is written to the stock ledger with the balance after it, and its batches or serial numbers follow (8.23). Throws INSUFFICIENT_STOCK when the guard fails.
 */
export async function changeStock(tx: Tx, c: StockChange) {
  const dOn = c.onHand ?? 0, dRes = c.reserved ?? 0;
  const p = dOn ? await tx.package.findUniqueOrThrow({ where: { id: c.packageId }, select: { name: true, lotKind: true } }) : null, numbered = !!p && p.lotKind !== 'none';
  if (numbered) await lockLots(tx, c.packageId); // always before the stock itself, so that two changes never wait for each other
  await tx.$executeRaw`INSERT INTO "StockLevel" ("id", "tenantId", "workspaceId", "packageId", "locationId", "onHand", "reserved", "updatedAt")
    VALUES (gen_random_uuid()::text, ${tenantId()}, ${c.workspaceId}, ${c.packageId}, ${c.locationId}, 0, 0, now())
    ON CONFLICT ("tenantId", "packageId", "locationId") DO NOTHING`;
  const rows = await tx.$queryRaw<{ onHand: number; reserved: number }[]>`UPDATE "StockLevel"
    SET "onHand" = "onHand" + ${dOn}::int, "reserved" = "reserved" + ${dRes}::int, "updatedAt" = now()
    WHERE "tenantId" = ${tenantId()} AND "packageId" = ${c.packageId} AND "locationId" = ${c.locationId}
      AND "onHand" + ${dOn}::int >= 0 AND "reserved" + ${dRes}::int >= 0 AND ("onHand" + ${dOn}::int) - ("reserved" + ${dRes}::int) >= 0
    RETURNING "onHand", "reserved"`;
  if (!rows.length) {
    const p = await tx.package.findUnique({ where: { id: c.packageId }, select: { name: true } });
    const now = await tx.stockLevel.findUnique({ where: { tenantId_packageId_locationId: { tenantId: tenantId(), packageId: c.packageId, locationId: c.locationId } } });
    throw new BadRequestException({ code: 'INSUFFICIENT_STOCK', message: `Not enough stock of ${p?.name ?? 'a product'}: ${now ? availableQty(now) : 0} available`, details: { packageId: c.packageId, available: now ? availableQty(now) : 0 } });
  }
  const after = { onHand: Number(rows[0].onHand), reserved: Number(rows[0].reserved) };
  const qty = c.kind === 'reserve' || c.kind === 'release' ? dRes : dOn;
  await tx.stockMove.create({ data: { tenantId: tenantId(), workspaceId: c.workspaceId, packageId: c.packageId, locationId: c.locationId, kind: c.kind, qty, onHandAfter: after.onHand, reservedAfter: after.reserved, orderId: c.orderId ?? null, dispatchId: c.dispatchId ?? null, note: c.note?.slice(0, 500) ?? null, userId: auth().userId } });
  const lots = numbered ? await moveLots(tx, c, p!, dOn, after.onHand) : [];
  if (dOn - dRes < 0) await lowStockAlert(tx, c.workspaceId, c.packageId, c.locationId, after);
  return { ...after, lots };
}

/** One alert a day per product and location, to the people who manage stock in that business line. */
async function lowStockAlert(tx: Tx, workspaceId: string, packageId: string, locationId: string, after: { onHand: number; reserved: number }) {
  const p = await tx.package.findUnique({ where: { id: packageId }, select: { name: true, reorderLevel: true } });
  if (!p || !isLowStock(after, p.reorderLevel)) return;
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const marked = await tx.stockLevel.updateMany({ where: { packageId, locationId, OR: [{ lowAlertAt: null }, { lowAlertAt: { lt: today } }] }, data: { lowAlertAt: new Date() } });
  if (!marked.count) return;
  const loc = await tx.stockLocation.findUnique({ where: { id: locationId }, select: { name: true } });
  await notify(tx, await managersOf(tx, workspaceId), { type: 'low_stock', title: `Low stock: ${p.name}`, body: `${availableQty(after)} available at ${loc?.name ?? 'a location'} (reorder level ${p.reorderLevel}).`, link: `/app/inventory?low=1` });
}

/** Active people who may manage stock (or have another permission) in a business line, their roles resolved for it. null = the whole organization. */
export async function managersOf(tx: Tx, workspaceId: string | null, perm: PermissionKey = 'inventory.manage') {
  const users = await tx.user.findMany({
    where: { isActive: true }, take: 5000,
    select: { id: true, roles: { select: { workspaceId: true, validFrom: true, validTo: true, role: { select: { name: true, permissions: { select: { scope: true, isDeny: true, permission: { select: { key: true } } } } } } } } },
  });
  return users.filter((u) => {
    const a: RoleAssignment[] = u.roles.map((r) => ({ roleName: r.role.name, workspaceId: r.workspaceId, validFrom: r.validFrom, validTo: r.validTo, grants: r.role.permissions.map((p) => ({ key: p.permission.key, scope: p.scope as DataScope, isDeny: p.isDeny })) }));
    return !!resolvePermissions(a, { workspaceId })[perm];
  }).map((u) => u.id);
}
