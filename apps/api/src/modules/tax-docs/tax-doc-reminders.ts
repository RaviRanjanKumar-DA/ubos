import { dayGap, IRN_DAYS } from '@ubos/shared';
import { tenantFeatures } from '../../common/auth-for';
import { tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { istDate } from '../../common/ist';
import { notify } from '../../common/notify';
import { managersOf } from '../orders/stock';
import { MANAGE, today } from './tax-docs-core';

/** Once a day: e-way bills that end today or tomorrow, and bills whose 30 days for an e-invoice are nearly over. */
export class TaxDocReminders {
  constructor(private db: DbService) {}

  async run(force: boolean) {
    if (!force && Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })) < 9) return 0;
    const day = today(), tomorrow = istDate(new Date(Date.now() + 86_400_000));
    return this.db.tenant(async (tx) => {
      const ending = await tx.ewayBill.findMany({ where: { status: 'active', validTo: { in: [day, tomorrow] } }, take: 2000, select: { id: true, workspaceId: true, number: true, validTo: true, invoice: { select: { number: true } } } });
      const strict = await tx.gstSetting.findMany({ where: { eInvoice: 'over10' }, select: { gstin: true, eInvoiceFrom: true } });
      if ((!ending.length && !strict.length) || !(await tenantFeatures(tx)).features.has('svc.einvoice')) return 0;
      const first = async (key: string) => (await tx.reminderMark.createMany({ data: [{ tenantId: tenantId(), key }], skipDuplicates: true })).count > 0;
      let told = 0;
      for (const b of ending) if (await first(`eway:${b.id}:${b.validTo}`)) {
        await notify(tx, await managersOf(tx, b.workspaceId, MANAGE), { type: 'reminder', title: `E-way bill ${b.number} ends ${b.validTo === day ? 'today' : 'tomorrow'}`, body: `For invoice ${b.invoice.number}. If the goods are still on the way, extend it on the portal: from 8 hours before it ends to 8 hours after.`, link: '/app/tax-docs?tab=eway' });
        told++;
      }
      // Between the 25th and the 30th day.
      const late = !strict.length ? [] : await tx.invoice.findMany({ where: { status: 'issued', customerGstin: { not: null }, OR: strict.map((s) => ({ seller: { path: ['gstin'], equals: s.gstin }, issuedAt: { gte: new Date(Math.max(Date.now() - (IRN_DAYS + 1) * 86_400_000, Date.parse(`${s.eInvoiceFrom ?? '2000-01-01'}T00:00:00+05:30`))) } })), issuedAt: { lt: new Date(Date.now() - (IRN_DAYS - 5) * 86_400_000) }, eInvoices: { none: { docType: 'INV', status: { not: 'sent' } } } }, take: 2000, select: { id: true, workspaceId: true, number: true, issuedAt: true } });
      const fresh = new Map<string, typeof late>();
      for (const i of late) if (dayGap(istDate(i.issuedAt!), day) <= IRN_DAYS && await first(`irn:${i.id}`)) fresh.set(i.workspaceId, [...(fresh.get(i.workspaceId) ?? []), i]);
      for (const [ws, bills] of fresh) {
        await notify(tx, await managersOf(tx, ws, MANAGE), { type: 'reminder', title: bills.length === 1 ? `${bills[0].number} still needs its e-invoice` : `${bills.length} bills still need their e-invoice`, body: `${bills.slice(0, 5).map((b) => b.number).join(', ')}. The portal takes a bill only up to ${IRN_DAYS} days after its date.`, link: '/app/tax-docs' });
        told++;
      }
      return told;
    });
  }
}
