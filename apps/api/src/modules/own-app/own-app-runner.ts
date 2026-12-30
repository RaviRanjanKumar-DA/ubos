import { decrypt } from '../../auth/crypto';
import { tenantFeatures } from '../../common/auth-for';
import type { DbService } from '../../common/db.service';
import { newsFor } from './news';
import { pushKeys, wakeBrowser } from './web-push';

const AT_ONCE = 20, DAY_MS = 86_400_000;
/** Once a minute: wakes the phones of customers for whom something new was saved. */
export class OwnAppRunner {
  constructor(private db: DbService) {}

  async run(_t: { slug: string }) {
    const wake = await this.db.tenant(async (tx) => {
      const s = await tx.portalSetting.findFirst();
      if (!s?.isEnabled || !s.appEnabled) return [];
      const devices = await tx.portalDevice.findMany();
      if (!devices.length || !(await tenantFeatures(tx)).features.has('svc.ownapp')) return [];
      const now = new Date(), sessions = new Map((await tx.portalSession.findMany({ where: { id: { in: devices.map((d) => d.sessionId) } } })).map((x) => [x.id, x]));
      const dead = devices.filter((d) => { const x = sessions.get(d.sessionId); return !x || x.revokedAt || x.expiresAt < now; });
      if (dead.length) await tx.portalDevice.deleteMany({ where: { id: { in: dead.map((d) => d.id) } } });
      const by = new Map<string, typeof devices>(), out: typeof devices = [];
      for (const d of devices) if (!dead.includes(d)) { const c = sessions.get(d.sessionId)!.customerId; by.set(c, [...(by.get(c) ?? []), d]); }
      const old = new Date(now.getTime() - DAY_MS), at = { gt: old }, ids = [...by.keys()], latest = new Map<string, Date>(), seen = (id: string, d: Date | null) => { if (d && d > (latest.get(id) ?? old)) latest.set(id, d); };
      // One question per kind for everybody; only customers for whom something is newer are then looked at closely.
      const [message, bills, replies, docs] = await Promise.all([
        tx.portalMessage.findFirst({ where: { withdrawnAt: null, createdAt: at }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
        tx.invoice.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, status: 'issued', issuedAt: at }, _max: { issuedAt: true } }),
        tx.ticketMessage.findMany({ where: { kind: 'reply', createdAt: at, ticket: { customerId: { in: ids } } }, select: { createdAt: true, ticket: { select: { customerId: true } } } }),
        tx.portalDocument.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, isArchived: false, createdAt: at }, _max: { createdAt: true } }),
      ]);
      if (message) for (const id of ids) seen(id, message.createdAt);
      for (const b of bills) seen(b.customerId, b._max.issuedAt);
      for (const r of replies) seen(r.ticket.customerId, r.createdAt);
      for (const d of docs) seen(d.customerId, d._max.createdAt);
      for (const [customerId, newest] of latest) {
        const list = by.get(customerId)!.filter((d) => d.pushedAt < newest);
        if (!list.length) continue;
        const first = list.reduce((a, d) => (d.pushedAt < a ? d.pushedAt : a), now), news = await newsFor(tx, customerId, s, first > old ? first : old, 1);
        // Claimed before it is sent, so two servers never wake a phone twice for the same thing.
        for (const d of list) if ((await tx.portalDevice.updateMany({ where: { id: d.id, pushedAt: d.pushedAt }, data: { pushedAt: newest } })).count && news[0] && news[0].at > d.pushedAt) out.push(d);
      }
      return out;
    });
    if (!wake.length) return;
    const keys = await pushKeys(this.db.platform);
    for (let i = 0; i < wake.length; i += AT_ONCE) {
      const part = wake.slice(i, i + AT_ONCE), done = await Promise.all(part.map((d) => wakeBrowser(keys, decrypt(d.endpointEnc))));
      await this.db.tenant(async (tx) => {
        for (const [n, d] of part.entries()) {
          if (done[n] === 'gone') await tx.portalDevice.deleteMany({ where: { id: d.id } });
          else if (done[n] === 'later') await tx.portalDevice.updateMany({ where: { id: d.id }, data: { pushedAt: d.pushedAt } }); // tried again in a minute
        }
      });
    }
  }
}
