import { dayGap, dueStage } from '@ubos/shared';
import { tenantFeatures } from '../../common/auth-for';
import { tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { managersOf } from '../orders/stock';
import { money, PAY, today } from './purchase-core';

/** Tells whoever pays suppliers which bills are due: a week before, the day before, on the day and once after. One message per business line a day. */
export class PurchaseReminders {
  constructor(private db: DbService) {}

  async run(force: boolean) {
    if (!force && Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })) < 9) return 0;
    const day = today();
    return this.db.tenant(async (tx) => {
      const open = await tx.purchaseBill.findMany({ where: { status: 'open', duePaise: { gt: 0 }, OR: [{ dueOn: { not: null } }, { payBy: { not: null } }] }, take: 5000, select: { id: true, workspaceId: true, dueOn: true, payBy: true, duePaise: true, supplier: { select: { name: true } } } });
      if (!open.length || !(await tenantFeatures(tx)).features.has('svc.purchases')) return 0;
      const fresh = new Map<string, typeof open>();
      for (const b of open) {
        const when = b.dueOn && b.payBy ? (b.dueOn < b.payBy ? b.dueOn : b.payBy) : (b.dueOn ?? b.payBy)!; // whichever comes first
        const stage = dueStage(dayGap(day, when));
        if (stage && (await tx.reminderMark.createMany({ data: [{ tenantId: tenantId(), key: `buy:${b.id}:${when}:${stage}` }], skipDuplicates: true })).count) fresh.set(b.workspaceId, [...(fresh.get(b.workspaceId) ?? []), b]);
      }
      for (const [ws, bills] of fresh) {
        const total = money(bills.reduce((n, b) => n + b.duePaise, 0)), names = [...new Set(bills.map((b) => b.supplier.name))];
        await notify(tx, await managersOf(tx, ws, PAY), { type: 'reminder', title: bills.length === 1 ? `${total} to pay to ${names[0]}` : `${bills.length} supplier bills to pay: ${total}`, body: `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}. Due within a week, or already late.`, link: '/app/purchases' });
      }
      return fresh.size;
    });
  }
}
