import type { Prisma, Tx } from '@ubos/database';
import { cleanRef, commissionFor } from '@ubos/shared';
import { tenantFeatures } from './auth-for';
import { ctx } from './context';
import { activity } from './lead-ops';
import { notify } from './notify';

/**
 * Affiliate links (8.5). A visitor who came through a partner's link sends its code with every public form (_ref, read
 * by checkHuman). The lead made from the form is then the partner's, and a paid event ticket earns them a commission.
 */

/** The partner whose link this visitor used, when that partner may bring people to this business line. */
export async function linkPartner(tx: Tx, workspaceId: string, person: { customerId?: string | null; mobile?: string | null; email?: string | null }): Promise<Prisma.PartnerGetPayload<object> | null> {
  const ref = cleanRef(ctx().affiliateRef);
  if (!ref) return null;
  const s = await tx.affiliateSetting.findFirst({ select: { isEnabled: true } });
  if (!s?.isEnabled || !(await tenantFeatures(tx)).features.has('module.partners')) return null;
  const p = await tx.partner.findFirst({ where: { refCode: ref, status: 'active' } });
  if (!p || (p.workspaceIds.length && !p.workspaceIds.includes(workspaceId))) return null;
  // Nobody earns on their own purchase.
  const self = (p.customerId && p.customerId === person.customerId) || (p.mobile && p.mobile === person.mobile) || (p.email && p.email === person.email?.toLowerCase());
  return self ? null : p;
}

/** A new lead that came through a partner's link belongs to that partner. A lead the team already had stays as it is. */
export async function creditLead(tx: Tx, lead: { id: string; tenantId: string; workspaceId: string; partnerId: string | null }, customer: { id: string; mobile: string | null; email: string | null }) {
  if (lead.partnerId) return;
  const p = await linkPartner(tx, lead.workspaceId, { customerId: customer.id, mobile: customer.mobile, email: customer.email });
  if (!p) return;
  await tx.lead.update({ where: { id: lead.id }, data: { partnerId: p.id } });
  await tx.leadActivity.create({ data: activity(lead, null, { type: 'remark', remark: `Came through the link of ${p.name} (${p.code})`, data: { partnerId: p.id } }) });
}

/** A paid ticket bought through a partner's link: a commission to approve, once per ticket. */
export async function commissionOnTicket(tx: Tx, e: { title: string; workspaceId: string }, r: { id: string; tenantId: string; leadId: string | null; partnerId: string | null; amountPaise: number }, what = 'Ticket') {
  if (!r.partnerId || !r.leadId || r.amountPaise <= 0) return;
  if (await tx.partnerCommission.findFirst({ where: { kind: 'ticket', sourceId: r.id, status: { not: 'cancelled' } }, select: { id: true } })) return;
  const p = await tx.partner.findUnique({ where: { id: r.partnerId } });
  if (!p) return;
  await tx.partnerCommission.create({ data: {
    tenantId: r.tenantId, partnerId: p.id, leadId: r.leadId, workspaceId: e.workspaceId, kind: 'ticket', sourceId: r.id, note: `${what}: ${e.title}`.slice(0, 300),
    basePaise: r.amountPaise, pct: p.commissionPct, flatPaise: p.commissionFlatPaise, amountPaise: commissionFor(r.amountPaise, p.commissionPct, p.commissionFlatPaise),
  } });
  if (p.managerId) await notify(tx, [p.managerId], { type: 'reminder', title: `Commission to approve for ${p.name}`, link: '/app/partners?tab=commissions' });
}

/** Tickets that were cancelled earn nothing, unless the commission was already paid out. */
export async function cancelTicketCommissions(tx: Tx, registrationIds: string[], note: string) {
  if (registrationIds.length) await tx.partnerCommission.updateMany({ where: { kind: 'ticket', sourceId: { in: registrationIds }, status: { in: ['pending', 'approved'] } }, data: { status: 'cancelled', note, decidedAt: new Date() } });
}
