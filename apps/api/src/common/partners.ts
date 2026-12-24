import type { Tx } from '@ubos/database';
import { commissionFor } from '@ubos/shared';
import { dealValueOf } from './process-engine';
import { notify } from './notify';

/**
 * 6.3: when a partner's lead is won, a pending commission is made from the deal value (accepted quote, else the
 * business line's value field) at the partner's rate. Once per lead; a cancelled one can be made again by a new win.
 */
export async function commissionOnWin(tx: Tx, leadId: string) {
  const lead = await tx.lead.findUnique({ where: { id: leadId } });
  if (!lead?.partnerId) return null;
  if (await tx.partnerCommission.findFirst({ where: { leadId, kind: 'deal', status: { not: 'cancelled' } } })) return null;
  const p = await tx.partner.findUnique({ where: { id: lead.partnerId } });
  if (!p) return null;
  const quote = await tx.quote.findFirst({ where: { leadId, status: 'accepted' }, orderBy: { decidedAt: 'desc' }, select: { id: true } });
  const base = await dealValueOf(tx, lead, quote?.id);
  // The sale was an event ticket that already earned them a commission.
  if (base <= 0 && (await tx.partnerCommission.findFirst({ where: { leadId, kind: 'ticket', status: { not: 'cancelled' } } }))) return null;
  const c = await tx.partnerCommission.create({ data: { tenantId: lead.tenantId, partnerId: p.id, leadId, workspaceId: lead.workspaceId, basePaise: base, pct: p.commissionPct, flatPaise: p.commissionFlatPaise, amountPaise: commissionFor(base, p.commissionPct, p.commissionFlatPaise) } });
  if (p.managerId) await notify(tx, [p.managerId], { type: 'reminder', title: `Commission to approve for ${p.name}`, link: '/app/partners?tab=commissions' });
  return c;
}
