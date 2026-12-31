import type { PrismaClient } from '@ubos/database';
import { MEMBERSHIP_LIVE, type Use } from '@ubos/shared';

type Counted = { tenantId: string; _count: { _all: number } };
export type PerTenant = Map<string, number>;
const by = { by: ['tenantId'] as ['tenantId'], _count: { _all: true as const } };
const map = (rows: Counted[]): PerTenant => new Map(rows.map((r) => [r.tenantId, r._count._all]));

/** How each line of packages/shared/src/feature-usage.ts is counted, for all organizations at once. A line without a count does not compile. */
const counters = (p: PrismaClient, now: Date): Record<Use, () => PromiseLike<unknown>> => {
  const month = new Date(now.getTime() - 30 * 86_400_000);
  return {
    lead: () => p.lead.groupBy({ ...by, where: { deletedAt: null } }),
    customer: () => p.customer.groupBy({ ...by, where: { mergedIntoId: null } }),
    call: () => p.call.groupBy({ ...by, where: { startedAt: { gte: month } } }),
    phone: () => p.device.groupBy({ ...by, where: { revokedAt: null } }),
    ivrNumber: () => p.ivrNumber.groupBy({ ...by, where: { isActive: true, isArchived: false } }),
    chat: () => p.conversation.groupBy(by),
    emailCampaign: () => p.emailCampaign.groupBy(by),
    landingPage: () => p.landingPage.groupBy({ ...by, where: { isPublished: true, isArchived: false } }),
    quote: () => p.quote.groupBy(by),
    invoice: () => p.invoice.groupBy({ ...by, where: { status: 'issued' } }),
    salesOrder: () => p.salesOrder.groupBy(by),
    stock: () => p.stockLevel.groupBy({ ...by, where: { onHand: { gt: 0 } } }),
    contract: () => p.contract.groupBy(by),
    process: () => p.processRun.groupBy(by),
    expense: () => p.expense.groupBy(by),
    accounting: () => p.accountingRecord.groupBy(by),
    ticket: () => p.ticket.groupBy(by),
    employee: () => p.employee.groupBy(by),
    attendance: () => p.attendance.groupBy({ ...by, where: { createdAt: { gte: month } } }),
    payslip: () => p.payslip.groupBy(by),
    asset: () => p.asset.groupBy({ ...by, where: { isArchived: false } }),
    incentive: () => p.incentiveStatement.groupBy(by),
    project: () => p.project.groupBy(by),
    timeEntry: () => p.timeEntry.groupBy(by),
    visit: () => p.fieldVisit.groupBy(by),
    event: () => p.event.groupBy({ ...by, where: { isArchived: false } }),
    partner: () => p.partner.groupBy({ ...by, where: { status: 'active' } }),
    app: () => p.integrationConnection.groupBy({ ...by, where: { status: 'active' } }),
    aiRequest: () => p.aiRequest.groupBy(by),
    agentRun: () => p.aiAgentRun.groupBy(by),
    customRecord: () => p.customRecord.groupBy({ ...by, where: { deletedAt: null } }),
    automation: async () => {
      const on = { ...by, where: { isActive: true, isArchived: false } };
      const [r, f] = await Promise.all([p.automationRule.groupBy(on), p.automationFlow.groupBy(on)]), rules = map(r), flows = map(f);
      return [...new Set([...rules.keys(), ...flows.keys()])].map((tenantId) => ({ tenantId, _count: { _all: (rules.get(tenantId) ?? 0) + (flows.get(tenantId) ?? 0) } }));
    },
    course: () => p.course.groupBy({ ...by, where: { isPublished: true } }),
    test: () => p.assessment.groupBy({ ...by, where: { isArchived: false } }),
    batch: () => p.batch.groupBy({ ...by, where: { isArchived: false } }),
    certificate: () => p.certificate.groupBy({ ...by, where: { status: 'valid' } }),
    membership: () => p.membership.groupBy({ ...by, where: { status: { in: MEMBERSHIP_LIVE } } }),
    checkout: () => p.checkoutOrder.groupBy({ ...by, where: { status: 'paid' } }),
    survey: () => p.surveyResponse.groupBy({ ...by, where: { status: 'answered' } }),
    loyalty: () => p.loyaltySetting.groupBy({ ...by, where: { enabled: true } }),
    affiliate: () => p.partner.groupBy({ ...by, where: { refCode: { not: null }, status: 'active' } }),
    website: () => p.website.groupBy({ ...by, where: { isPublished: true } }),
    directBill: () => p.invoice.groupBy({ ...by, where: { leadId: null, status: 'issued', posSale: null } }),
    purchase: () => p.purchaseBill.groupBy({ ...by, where: { kind: 'bill', status: 'open' } }),
    gstReturn: () => p.gstReturn.groupBy(by),
    einvoice: () => p.eInvoice.groupBy({ ...by, where: { status: 'registered' } }),
    eway: () => p.ewayBill.groupBy({ ...by, where: { number: { not: null } } }),
    lot: () => p.stockLot.groupBy(by),
    parcel: () => p.shipment.groupBy({ ...by, where: { awb: { not: null } } }),
    waOrder: () => p.whatsAppOrder.groupBy(by),
    social: () => p.socialPostTarget.groupBy({ ...by, where: { state: 'posted' } }),
    review: () => p.reviewRequest.groupBy({ ...by, where: { status: 'sent' } }),
    candidate: () => p.jobCandidate.groupBy(by),
    sharedFile: () => p.sharedFile.groupBy({ ...by, where: { deletedAt: null } }),
    posSale: () => p.posSale.groupBy(by),
    storeOrder: () => p.storeOrder.groupBy({ ...by, where: { status: 'placed' } }),
    bankLine: () => p.bankLine.groupBy(by),
    ownApp: () => p.portalSession.groupBy({ ...by, where: { appSeenAt: { not: null }, revokedAt: null } }),
    communityPost: () => p.communityPost.groupBy({ ...by, where: { deletedAt: null } }),
    trainee: () => p.trainingPerson.groupBy({ ...by, where: { removedAt: null } }),
    bulkCall: () => p.call.groupBy({ ...by, where: { campaignId: { not: null } } }),
    aiCall: () => p.aiCallerCall.groupBy({ ...by, where: { status: { not: 'held' } } }),
    bulkMessage: () => p.bulkMessageRecipient.groupBy({ ...by, where: { status: 'sent' } }),
    waTemplate: () => p.messageTemplate.groupBy({ ...by, where: { metaId: { not: null }, status: 'approved' } }),
    video: () => p.classVideo.groupBy({ ...by, where: { isArchived: false } }),
    students: async () => (await p.$queryRaw<{ tenantId: string; n: number }[]>`SELECT "tenantId", count(DISTINCT "customerId")::int AS n FROM "CustomerAccess" WHERE status = 'active' AND ("expiresAt" IS NULL OR "expiresAt" > ${now}) GROUP BY 1`)
      .map((r) => ({ tenantId: r.tenantId, _count: { _all: r.n } })),
  };
};

// Every counter gives rows of the shape Counted; Prisma's own type for them needs its arguments spelled out in place.
const AT_ONCE = 6; // leaves database connections free for customers while the owner looks
/** Every count, by line and organization. */
export async function countUses(p: PrismaClient, now = new Date()): Promise<Record<Use, PerTenant>> {
  const todo = Object.entries(counters(p, now)) as [Use, () => PromiseLike<unknown>][], out: Partial<Record<Use, PerTenant>> = {};
  while (todo.length) await Promise.all(todo.splice(0, AT_ONCE).map(async ([key, run]) => { out[key] = map((await run()) as Counted[]); }));
  return out as Record<Use, PerTenant>;
}
