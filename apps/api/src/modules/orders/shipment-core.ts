import { SHIPMENT_ENDED, SHIPMENT_NAMES, shipmentStatus, TRACK_DAYS, trackAgainHours, type ShipmentStatus } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { readConfig } from '../integration-runtime';
import { restatus } from './orders.controller';
import { Shiprocket, type Tracked } from './shiprocket';

export type Shipment = Prisma.ShipmentGetPayload<object>;
const HOUR = 3_600_000;
export const trackingPage = (awb: string) => `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`;

/** The organization's own Shiprocket account, when it is switched on. */
export async function courierAccount(tx: Tx) {
  const conn = await tx.integrationConnection.findFirst({ where: { key: 'shiprocket', workspaceId: null, status: 'active' } }), cfg = readConfig(conn?.configEncrypted);
  return conn && cfg.values.email && cfg.values.password ? new Shiprocket(tenantId(), cfg) : null;
}

/** The dispatch no longer names a courier, so another booking can take its place. */
export const freeDispatch = (tx: Tx, s: Shipment) => tx.dispatch.updateMany({ where: { id: s.dispatchId, trackingNo: s.awb }, data: { carrier: null, trackingNo: null, trackingUrl: null } });

/** Takes in what the courier says. A parcel that has ended stays as it is; people hear of it only when something changed. */
export async function applyTracking(db: DbService, tx: Tx, id: string, t: Tracked) {
  const s = await tx.shipment.findUniqueOrThrow({ where: { id }, include: { dispatch: { include: { order: { include: { lead: { select: { ownerId: true } } } } } } } });
  if (SHIPMENT_ENDED.includes(s.status as ShipmentStatus) || s.status === 'new') return s;
  const next = shipmentStatus(t.text) ?? (s.status as ShipmentStatus), ended = SHIPMENT_ENDED.includes(next), now = Date.now();
  const deliveredAt = next === 'delivered' ? t.deliveredAt ?? new Date() : null;
  // Only one of two answers that arrive together may tell the news.
  const done = await tx.shipment.updateMany({ where: { id, status: s.status }, data: {
    status: next, statusText: t.text ?? s.statusText, expectedOn: t.expectedOn ?? s.expectedOn, checkedAt: new Date(), deliveredAt, ...(t.steps.length ? { steps: t.steps as unknown as Prisma.InputJsonValue } : {}),
    nextCheckAt: ended || now - s.createdAt.getTime() > TRACK_DAYS * 24 * HOUR ? null : new Date(now + trackAgainHours(next) * HOUR),
  } });
  if (!done.count || next === s.status) return tx.shipment.findUniqueOrThrow({ where: { id } });
  const d = s.dispatch, o = d.order;
  if (next === 'delivered' && (await tx.dispatch.updateMany({ where: { id: d.id, status: 'shipped' }, data: { status: 'delivered', deliveredAt } })).count) await restatus(tx, o.id);
  if (next === 'cancelled') await freeDispatch(tx, s);
  await db.audit(tx, { workspaceId: s.workspaceId, entity: 'shipment', entityId: id, action: 'courier.status', oldValue: { status: s.status }, newValue: { status: next, dispatch: d.number, says: t.text } });
  if (next !== 'moving' && next !== 'booked') {
    const todo = next === 'failed' ? 'Call the customer and check the address.' : next === 'back' ? 'Check the goods, then mark the dispatch returned so they are in stock again.' : null;
    await notify(tx, [...new Set([o.lead.ownerId, s.createdById].filter((u): u is string => !!u))], { type: 'order', title: `${o.number}: ${SHIPMENT_NAMES[next].toLowerCase()}`, body: [s.courier, s.awb, todo].filter(Boolean).join(' · '), link: `/app/orders/${o.id}` });
  }
  return tx.shipment.findUniqueOrThrow({ where: { id } });
}
