import { freshness } from '@ubos/shared';
import { tenantFeatures } from '../../common/auth-for';
import { tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { today } from './lots';
import { managersOf } from './stock';

/** Once a day: batches in stock that end soon, and once more when they have ended. One message per business line. */
export class LotReminders {
  constructor(private db: DbService) {}

  async run(force: boolean) {
    if (!force && Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })) < 9) return 0;
    const day = today();
    return this.db.tenant(async (tx) => {
      const products = new Map((await tx.package.findMany({ where: { lotKind: { not: 'none' } }, select: { id: true, name: true, expiryWarnDays: true } })).map((p) => [p.id, p]));
      if (!products.size || !(await tenantFeatures(tx)).features.has('svc.lots')) return 0;
      const lots = await tx.stockLot.findMany({ where: { packageId: { in: [...products.keys()] }, expiresOn: { not: null, lte: new Date(Date.parse(day) + 366 * 86_400_000).toISOString().slice(0, 10) }, levels: { some: { qty: { gt: 0 } } } }, orderBy: { expiresOn: 'asc' }, take: 5000 });
      const lines = new Map<string, { soon: string[]; expired: string[] }>();
      for (const l of lots) {
        const p = products.get(l.packageId)!, state = freshness(l.expiresOn, day, p.expiryWarnDays);
        if (state !== 'soon' && state !== 'expired') continue;
        if (!(await tx.reminderMark.createMany({ data: [{ tenantId: tenantId(), key: `lot:${l.id}:${l.expiresOn}:${state}` }], skipDuplicates: true })).count) continue;
        const line = lines.get(l.workspaceId) ?? { soon: [], expired: [] };
        line[state].push(`${p.name} ${l.code} (${l.expiresOn!.split('-').reverse().join('/')})`);
        lines.set(l.workspaceId, line);
      }
      for (const [ws, { soon, expired }] of lines) {
        const title = [expired.length && `${expired.length} expired`, soon.length && `${soon.length} expiring soon`].filter(Boolean).join(', ');
        await notify(tx, await managersOf(tx, ws), { type: 'reminder', title: `Stock: ${title}`, body: [...expired, ...soon].slice(0, 6).join(', '), link: `/app/inventory?tab=lots&view=${expired.length ? 'expired' : 'soon'}` });
      }
      return lines.size;
    });
  }
}
