import { tenantFeatures } from '../../common/auth-for';
import { DbService } from '../../common/db.service';
import { applyTracking, courierAccount } from './shipment-core';
import { CourierError } from './shiprocket';

const AT_ONCE = 20, HOUR = 3_600_000;

/** Asks the courier about parcels on their way: a few each minute, each parcel every one to four hours. */
export class ShipmentTracker {
  constructor(private db: DbService) {}

  async run(force: boolean) {
    const now = new Date();
    const job = await this.db.tenant(async (tx) => {
      const due = await tx.shipment.findMany({ where: { nextCheckAt: force ? { not: null } : { lte: now }, awb: { not: null } }, orderBy: { nextCheckAt: 'asc' }, take: AT_ONCE, select: { id: true, awb: true } });
      if (!due.length) return null;
      const account = (await tenantFeatures(tx)).features.has('svc.courier') ? await courierAccount(tx) : null;
      // Set forward first, so that an answer that never comes does not make UBOS ask every minute.
      await tx.shipment.updateMany({ where: { id: { in: due.map((s) => s.id) } }, data: { nextCheckAt: new Date(now.getTime() + (account ? 1 : 6) * HOUR) } });
      return account && { due, account };
    });
    for (const s of job?.due ?? []) {
      try {
        const t = await job!.account.track(s.awb!);
        await this.db.tenant((tx) => applyTracking(this.db, tx, s.id, t));
      } catch (e) {
        if (e instanceof CourierError) break; // no answer or no access: the others would wait in vain too
        throw e;
      }
    }
    return job?.due.length ?? 0;
  }
}
