import { BadRequestException, ConflictException, HttpException } from '../../http/exceptions';
import {
  accessEndOfDate, beforeGst, GST_RATES_BP, isMembershipStatus, MEMBERSHIP_EVERY, MEMBERSHIP_LIMITS, MEMBERSHIP_LIVE, membershipEnded, nextMembershipStatus, paymentCount, type MembershipEvery, type MembershipStatus,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import type { DbService } from '../../common/db.service';
import { authFor } from '../../common/auth-for';
import { contextStore, ctx, tenantId, type TenantInfo } from '../../common/context';
import { istDate } from '../../common/ist';
import { activity } from '../../common/lead-ops';
import { Logger } from '../../common/logger';
import { notify } from '../../common/notify';
import { asWorkspace } from '../../common/per-workspace';
import type { Mailer } from '../../auth/mailer';
import { readConfig, type IntegrationConfig } from '../integration-runtime';
import { recordInvoicePayment } from '../finance/invoice-payments';
import { draftInvoice, issueInvoice, type InvoiceDraftInput } from '../finance/invoices.controller';
import { razorpay } from '../finance/payment-links';
import { appBase, pagesBase } from '../../common/addresses';

/** What Razorpay tells about a subscription, in webhooks and when asked. Times are Unix seconds. */
export interface GatewaySubscription { id?: string; status?: string; current_start?: number | null; current_end?: number | null; charge_at?: number | null; start_at?: number | null }
interface GatewayInvoice { status?: string; payment_id?: string | null; amount_paid?: number; paid_at?: number | null; billing_start?: number | null; billing_end?: number | null }
interface News { subscription: GatewaySubscription; payment?: { id?: string; amount?: number }; at: Date }
interface Charge { paymentId: string; amountPaise: number; start: Date; end: Date; paidAt: Date }
type Row = Prisma.MembershipGetPayload<{ include: { plan: { include: { package: true } } } }>;
interface Mail { to: string; subject: string; text: string }

const DAY = 86_400_000;
const log = new Logger('Memberships');
const when = (s?: number | null) => (s ? new Date(s * 1000) : null);
const longDate = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
export const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const joinUrl = (org: string, slug: string) => `${pagesBase()}/join/${encodeURIComponent(org)}/${slug}`;
const WITH_PLAN = { plan: { include: { package: true } } } satisfies Prisma.MembershipInclude;
const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

export async function gateway(tx: Tx) {
  const conn = await tx.integrationConnection.findFirst({ where: { key: 'razorpay', workspaceId: null, status: 'active' } });
  return conn ? readConfig(conn.configEncrypted) : null;
}
const needGateway = (cfg: IntegrationConfig | null): IntegrationConfig => {
  if (!cfg) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Razorpay is not connected (Integrations → Razorpay)' });
  return cfg;
};

// ── Joining ──

/** The plan at Razorpay. It cannot be edited there, so a new price (or another Razorpay account) means a new one. */
async function gatewayPlan(db: DbService, cfg: IntegrationConfig, planId: string) {
  const p = await db.tenant((tx) => tx.membershipPlan.findUniqueOrThrow({ where: { id: planId } }));
  if (p.providerPlanId && p.providerKeyId === cfg.values.keyId) return p.providerPlanId;
  const e = MEMBERSHIP_EVERY[p.every as MembershipEvery];
  const made = await razorpay<{ id: string }>(cfg, '/v1/plans', { period: e.period, interval: e.interval, item: { name: p.name.slice(0, 100), amount: p.pricePaise, currency: 'INR' }, notes: { ubos_plan_id: p.id } });
  // Only if nobody changed the price in the meantime; otherwise the next member makes its own.
  await db.tenant((tx) => tx.membershipPlan.updateMany({ where: { id: p.id, pricePaise: p.pricePaise, every: p.every }, data: { providerPlanId: made.id, providerKeyId: cfg.values.keyId } }));
  return made.id;
}

export interface Joining { planId: string; customerId: string; leadId: string; source: 'staff' | 'page'; userId: string; consent: boolean }
/**
 * A membership waiting for the customer's approval, with the page to approve it on. Asking again gives the same page
 * while it is open. Someone who is already a member is not signed up twice.
 */
export async function startMembership(db: DbService, j: Joining) {
  const prep = await db.tenant(async (tx) => {
    await lock(tx, `membership:${j.planId}:${j.customerId}`);
    const plan = await tx.membershipPlan.findUniqueOrThrow({ where: { id: j.planId } });
    const cfg = needGateway(await gateway(tx));
    const mine = await tx.membership.findMany({ where: { planId: plan.id, customerId: j.customerId, status: { in: ['new', 'created', ...MEMBERSHIP_LIVE] } }, orderBy: { createdAt: 'desc' } });
    if (mine.some((m) => MEMBERSHIP_LIVE.includes(m.status as MembershipStatus))) throw new ConflictException({ code: 'ALREADY_MEMBER', message: 'This customer already has this membership' });
    const open = mine.find((m) => m.status === 'created' && m.url && linkUntil(m) > new Date(Date.now() + 3_600_000) && m.pricePaise === plan.pricePaise && m.every === plan.every && m.cycles === plan.cycles && m.trialDays === plan.trialDays);
    if (open) {
      if (j.consent && !open.consentAt) await tx.membership.update({ where: { id: open.id }, data: { consentAt: new Date() } });
      return { open };
    }
    const m = await tx.membership.create({ data: { tenantId: tenantId(), workspaceId: plan.workspaceId, planId: plan.id, customerId: j.customerId, leadId: j.leadId, pricePaise: plan.pricePaise, every: plan.every, cycles: plan.cycles, trialDays: plan.trialDays, graceDays: plan.graceDays, source: j.source, consentAt: j.consent ? new Date() : null, createdById: j.userId } });
    return { m, cfg, old: mine.filter((x) => x.status === 'created' && x.providerId) };
  });
  if ('open' in prep) return prep.open!;
  const { m, cfg } = prep;
  try {
    // The old page must stop working first, or the customer could approve both.
    for (const o of prep.old) await endMembership(db, o.id, 'staff', 'Replaced by a new link');
    const until = linkUntil(m);
    const made = await razorpay<{ id: string; short_url: string }>(cfg, '/v1/subscriptions', {
      plan_id: await gatewayPlan(db, cfg, m.planId), total_count: paymentCount(m.every as MembershipEvery, m.cycles), quantity: 1, customer_notify: true,
      expire_by: Math.floor(until.getTime() / 1000), ...(m.trialDays ? { start_at: Math.floor((until.getTime() + m.trialDays * DAY) / 1000) } : {}), notes: { ubos_membership_id: m.id },
    });
    return await db.tenant(async (tx) => {
      const out = await tx.membership.update({ where: { id: m.id }, data: { status: 'created', providerId: made.id, url: made.short_url } });
      await db.audit(tx, { workspaceId: m.workspaceId, entity: 'membership', entityId: m.id, action: 'membership.created', newValue: { planId: m.planId, customerId: m.customerId, pricePaise: m.pricePaise, every: m.every, via: j.source } });
      return out;
    });
  } catch (e) {
    await db.tenant((tx) => tx.membership.update({ where: { id: m.id }, data: { status: 'expired', endedAt: new Date(), endedBy: 'gateway', endReason: e instanceof Error ? e.message.slice(0, 300) : null } }));
    throw e;
  }
}
/** The page is open for a week; for a day with free days, because those start when the page closes. */
export const linkUntil = (m: { createdAt: Date; trialDays: number }) => new Date(m.createdAt.getTime() + (m.trialDays ? 1 : MEMBERSHIP_LIMITS.linkDays) * DAY);

// ── News from Razorpay ──

/** A verified webhook about a subscription. The same news twice, or late, changes nothing. */
export async function membershipNews(db: DbService, mailer: Mailer, news: News) {
  const id = news.subscription.id;
  const row = id ? await db.tenant((tx) => tx.membership.findFirst({ where: { provider: 'razorpay', providerId: id }, select: { id: true } })) : null;
  if (!row) return { ok: true, ignored: true };
  const s = news.subscription, paid = news.payment;
  let duplicate = false;
  if (paid?.id && paid.amount) duplicate = !(await takeCharge(db, row.id, { paymentId: paid.id, amountPaise: paid.amount, start: when(s.current_start) ?? news.at, end: when(s.current_end) ?? news.at, paidAt: news.at }));
  await takeStatus(db, mailer, row.id, s, news.at);
  return { ok: true, ...(duplicate ? { duplicate } : {}) };
}

/** Money that came in: kept first, then access, then the bill. A bill that cannot be made never loses the payment. */
async function takeCharge(db: DbService, id: string, c: Charge) {
  const charge = await db.tenant(async (tx) => {
    await lock(tx, `membership-news:${id}`);
    if (await tx.membershipCharge.findUnique({ where: { tenantId_paymentId: { tenantId: tenantId(), paymentId: c.paymentId } }, select: { id: true } })) return null;
    const m = await tx.membership.findUniqueOrThrow({ where: { id }, include: WITH_PLAN });
    const made = await tx.membershipCharge.create({ data: { tenantId: tenantId(), membershipId: id, paymentId: c.paymentId, amountPaise: c.amountPaise, periodStart: c.start, periodEnd: c.end, paidAt: c.paidAt } });
    const paidUntil = m.paidUntil && m.paidUntil > c.end ? m.paidUntil : c.end;
    const accessId = await openAccess(tx, m, paidUntil);
    await tx.membership.update({ where: { id }, data: { paidUntil, accessId, paidCount: { increment: 1 }, startedAt: m.startedAt ?? c.paidAt, failedAt: null } });
    await db.audit(tx, { workspaceId: m.workspaceId, entity: 'membership', entityId: id, action: 'membership.charged', newValue: { amountPaise: c.amountPaise, reference: c.paymentId, paidUntil } });
    if (membershipEnded(m.status)) await notify(tx, await peopleOf(tx, m), { type: 'reminder', title: `Money came in on a finished membership: ${m.plan.name}`, body: `${rupees(c.amountPaise)}. Check if it has to be paid back.`, link: `/app/memberships/${id}` });
    return made;
  });
  if (!charge) return false;
  await billCharge(db, charge.id);
  return true;
}

/** Keeps the product's access open until the paid period ends, plus the days of grace. Never shortens it. */
async function openAccess(tx: Tx, m: Row, until: Date) {
  if (m.plan.package.accessKind === 'none') return m.accessId;
  const expiresAt = accessEndOfDate(istDate(new Date(until.getTime() + m.graceDays * DAY)));
  const mine = m.accessId ? await tx.customerAccess.findUnique({ where: { id: m.accessId } }) : null;
  const a = mine ?? (await tx.customerAccess.findFirst({ where: { customerId: m.customerId, packageId: m.plan.packageId, status: 'active' }, orderBy: [{ expiresAt: 'desc' }] }));
  // Taken away by a person on purpose: a payment does not give it back by itself.
  if (a?.status === 'revoked') { await notify(tx, await peopleOf(tx, m), { type: 'reminder', title: `A member without access paid: ${m.plan.name}`, body: 'Their access was taken away. Restore it, or cancel the membership.', link: `/app/memberships/${m.id}` }); return a.id; }
  if (!a) return (await tx.customerAccess.create({ data: { tenantId: m.tenantId, workspaceId: m.workspaceId, customerId: m.customerId, packageId: m.plan.packageId, leadId: m.leadId, startsAt: new Date(), expiresAt, notes: `Membership: ${m.plan.name}`.slice(0, 500), createdById: m.createdById } })).id;
  if (a.expiresAt && a.expiresAt < expiresAt) await tx.customerAccess.update({ where: { id: a.id }, data: { expiresAt, renewedAt: new Date(), reminderStage: 0, renewalLeadId: null } });
  return a.id;
}

async function peopleOf(tx: Tx, m: { leadId: string; createdById: string }) {
  const lead = await tx.lead.findUnique({ where: { id: m.leadId }, select: { ownerId: true } });
  return [...new Set([lead?.ownerId, m.createdById].filter(Boolean) as string[])];
}

/** The GST bill for a payment, paid at once, in the name of the person who made the plan. Returns why not, in plain words. */
export async function billCharge(db: DbService, chargeId: string): Promise<string | null> {
  const org = ctx().tenant!;
  const c = await db.tenant((tx) => tx.membershipCharge.findUniqueOrThrow({ where: { id: chargeId }, include: { membership: { include: WITH_PLAN } } }));
  if (c.invoiceId) return null;
  const m = c.membership;
  let why: string;
  try {
    const who = ctx().auth ?? asWorkspace(await authFor(db, org, m.plan.createdById), m.workspaceId);
    await contextStore.run({ traceId: `membership-bill-${chargeId}`, ip: null, tenant: org, auth: who }, () => db.tenant(async (tx) => {
      await lock(tx, `membership-bill:${chargeId}`);
      if ((await tx.membershipCharge.findUniqueOrThrow({ where: { id: chargeId } })).invoiceId) return;
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: m.leadId } });
      const seller = await tx.billingProfile.findUnique({ where: { workspaceId: m.workspaceId } });
      const gstBp = Math.round(Number(m.plan.package.gstRate) * 100);
      if (!(GST_RATES_BP as readonly number[]).includes(gstBp)) throw new BadRequestException({ code: 'GST_RATE', message: 'The GST rate of the product is not a valid rate' });
      const items = [{ description: `${m.plan.name}, ${longDate(c.periodStart)} to ${longDate(c.periodEnd)}`.slice(0, 300), hsnSac: null, qty: 1, unitPaise: beforeGst(c.amountPaise, gstBp, !!seller?.gstin), discountPaise: 0, gstBp }];
      const inv = await issueInvoice(db, tx, await draftInvoice(db, tx, { ...lead, customerId: m.customerId }, { items } as InvoiceDraftInput, null));
      await recordInvoicePayment(tx, inv, { amountPaise: c.amountPaise, mode: 'online', reference: c.paymentId, receivedAt: c.paidAt, userId: null, source: 'gateway' });
      await tx.membershipCharge.update({ where: { id: chargeId }, data: { invoiceId: inv.id, problem: null } });
    }));
    return null;
  } catch (e) {
    if (!(e instanceof HttpException)) log.error(e instanceof Error ? e.message : String(e));
    why = e instanceof HttpException ? e.message : 'Something went wrong while making the bill';
  }
  await db.tenant(async (tx) => {
    await tx.membershipCharge.update({ where: { id: chargeId }, data: { problem: why.slice(0, 300) } });
    if (c.problem !== why) await notify(tx, await peopleOf(tx, m), { type: 'reminder', title: `The bill for a membership payment was not made: ${m.plan.name}`, body: why, link: `/app/memberships/${m.id}` });
  });
  return why;
}

/** Moves the membership to what Razorpay says, tells the team, and writes to the customer when they have to do something. */
async function takeStatus(db: DbService, mailer: Mailer, id: string, s: GatewaySubscription, at: Date) {
  const org = ctx().tenant!;
  const mail = await db.tenant(async (tx): Promise<Mail | null> => {
    await lock(tx, `membership-news:${id}`);
    const m = await tx.membership.findUniqueOrThrow({ where: { id }, include: WITH_PLAN });
    const fresh = !m.lastEventAt || at >= m.lastEventAt;
    const next = nextMembershipStatus(m, { status: s.status, at });
    const data: Prisma.MembershipUpdateInput = fresh ? { lastEventAt: at, ...(membershipEnded(m.status) ? {} : { nextChargeAt: when(s.charge_at) }) } : {};
    if (!next) { if (fresh) await tx.membership.update({ where: { id }, data }); return null; }
    data.status = next;
    const failing = next === 'pending' || next === 'halted';
    const approved = MEMBERSHIP_LIVE.includes(next) && !MEMBERSHIP_LIVE.includes(m.status as MembershipStatus);
    if (approved && !m.startedAt) data.startedAt = at;
    if (failing) data.failedAt = m.failedAt ?? at; else if (next === 'active') data.failedAt = null;
    if (membershipEnded(next)) Object.assign(data, { endedAt: at, endedBy: m.endedBy ?? 'gateway', nextChargeAt: null });
    // Free days: access opens as soon as the customer has approved.
    const free = next === 'authenticated' && m.trialDays > 0 ? when(s.start_at ?? s.charge_at) : null;
    if (free) data.accessId = await openAccess(tx, m, free);
    await tx.membership.update({ where: { id }, data });
    await db.audit(tx, { workspaceId: m.workspaceId, entity: 'membership', entityId: id, action: `membership.${next}`, oldValue: { status: m.status }, newValue: { status: next } });

    const c = await tx.customer.findUniqueOrThrow({ where: { id: m.customerId }, select: { name: true, email: true } });
    const told: Partial<Record<MembershipStatus, string>> = { pending: 'The payment failed. Razorpay is trying again.', halted: 'The payment failed again and again, so nothing is collected any more. Ask them to pay or to approve again.', cancelled: 'The membership was cancelled.', completed: 'All payments of this membership are done.', paused: 'The membership was paused.' };
    const body = approved ? 'They approved the payments.' : told[next];
    if (body) {
      const lead = await tx.lead.findUnique({ where: { id: m.leadId } });
      if (lead) await tx.leadActivity.create({ data: activity(lead, null, { type: 'note', remark: `Membership ${m.plan.name}: ${body}` }) });
      await notify(tx, await peopleOf(tx, m), { type: failing ? 'reminder' : 'assignment', title: `${c.name}: ${m.plan.name}`, body, link: `/app/memberships/${id}` });
    }
    if (!c.email) return null;
    const portal = (await tx.portalSetting.findFirst({ select: { isEnabled: true } }))?.isEnabled ? `${appBase()}/portal/${org.slug}` : null;
    const e = MEMBERSHIP_EVERY[m.every as MembershipEvery];
    const letter = (subject: string, lines: (string | null)[]) => ({ to: c.email!, subject, text: [`Hello ${c.name},`, '', ...lines.filter((l) => l !== null), '', 'Thank you,', org.name].join('\n') });
    const cancelHow = portal ? `You can see or cancel it at any time here: ${portal}` : 'You can cancel it at any time. Just tell us, or use your UPI app or bank.';
    if (approved) return letter(`Your membership: ${m.plan.name}`, [`Your membership ${m.plan.name} is set up.`, `${rupees(m.pricePaise)} is taken by itself every ${e.per}${free ? `, for the first time on ${longDate(free)}` : ''}.`, 'Your bank tells you before each payment.', cancelHow]);
    if (failing && m.status !== 'pending') return letter(`Payment failed: ${m.plan.name}`, [`We could not collect ${rupees(m.pricePaise)} for ${m.plan.name}.`, next === 'pending' ? 'It will be tried again by itself. Please keep enough money in the account.' : 'Please open this page to pay or to choose another way to pay:', m.url && next === 'halted' ? m.url : null, cancelHow]);
    if (next === 'halted') return letter(`Your membership has stopped: ${m.plan.name}`, [`${rupees(m.pricePaise)} for ${m.plan.name} could not be collected, so we have stopped trying.`, 'Please open this page to pay or to choose another way to pay:', m.url]);
    return null;
  });
  if (mail) await mailer.send(mail.to, mail.subject, mail.text).catch(() => undefined);
}

// ── Ending and checking ──

const fetchSubscription = (cfg: IntegrationConfig, id: string) => razorpay<GatewaySubscription>(cfg, `/v1/subscriptions/${encodeURIComponent(id)}`, undefined, 'GET');

/** Stops the payments at Razorpay at once. What is already paid stays usable until its period ends. */
export async function endMembership(db: DbService, id: string, by: 'customer' | 'staff', reason: string | null) {
  const { m, cfg } = await db.tenant(async (tx) => ({ m: await tx.membership.findUniqueOrThrow({ where: { id } }), cfg: await gateway(tx) }));
  if (membershipEnded(m.status)) throw new BadRequestException({ code: 'ALREADY_ENDED', message: 'This membership has already ended' });
  if (m.providerId) {
    const live = needGateway(cfg);
    try { await razorpay(live, `/v1/subscriptions/${encodeURIComponent(m.providerId)}/cancel`, { cancel_at_cycle_end: false }); } catch (e) {
      // Refused because it is already over there (cancelled in the bank's app, say)? Then it is over here too.
      const now = await fetchSubscription(live, m.providerId).catch(() => null);
      if (!isMembershipStatus(now?.status) || !membershipEnded(now.status)) throw e;
    }
  }
  return db.tenant(async (tx) => {
    await lock(tx, `membership-news:${id}`);
    // Razorpay's own message about this may have been quicker; who ended it is what we know better.
    const out = await tx.membership.update({ where: { id }, data: { status: 'cancelled', endedAt: new Date(), endedBy: by, endReason: reason, nextChargeAt: null } });
    await db.audit(tx, { workspaceId: m.workspaceId, entity: 'membership', entityId: id, action: 'membership.cancelled', oldValue: { status: m.status }, newValue: { by, reason }, ...(by === 'customer' ? { actorType: 'customer' as const, actorId: m.customerId } : {}) });
    return out;
  });
}

/** Asks Razorpay how a membership stands, for news that never arrived: missing payments first, then the state. */
export async function checkMembership(db: DbService, mailer: Mailer, id: string) {
  const { m, cfg } = await db.tenant(async (tx) => ({ m: await tx.membership.update({ where: { id }, data: { checkedAt: new Date() } }), cfg: await gateway(tx) }));
  if (!m.providerId) return { found: 0 };
  const live = needGateway(cfg);
  const at = new Date();
  const s = await fetchSubscription(live, m.providerId);
  const { items = [] } = await razorpay<{ items?: GatewayInvoice[] }>(live, `/v1/invoices?subscription_id=${encodeURIComponent(m.providerId)}`, undefined, 'GET');
  let found = 0;
  for (const i of [...items].reverse()) {
    if (i.status !== 'paid' || !i.payment_id || !i.amount_paid) continue;
    const paidAt = when(i.paid_at) ?? at;
    if (await takeCharge(db, id, { paymentId: i.payment_id, amountPaise: i.amount_paid, start: when(i.billing_start) ?? paidAt, end: when(i.billing_end) ?? paidAt, paidAt })) found++;
  }
  await takeStatus(db, mailer, id, s, at);
  return { found };
}

/** Once an hour per organization: memberships whose payment day passed without news, and links that ran out. */
export class MembershipRunner {
  private looked = new Map<string, number>();
  constructor(private db: DbService, private mailer: Mailer) {}

  async run(org: TenantInfo, force: boolean) {
    if (!force && Date.now() - (this.looked.get(org.id) ?? 0) < 3_600_000) return 0;
    this.looked.set(org.id, Date.now());
    const now = Date.now(), quiet = new Date(now - 6 * 3_600_000), yesterday = new Date(now - DAY);
    const rows = await this.db.tenant(async (tx) => ((await gateway(tx)) ? tx.membership.findMany({
      where: { providerId: { not: null }, AND: [{ OR: [{ checkedAt: null }, { checkedAt: { lt: yesterday } }] }, { OR: [{ status: { in: [...MEMBERSHIP_LIVE] }, nextChargeAt: { lt: quiet } }, { status: 'created', trialDays: 0, createdAt: { lt: new Date(now - (MEMBERSHIP_LIMITS.linkDays + 1) * DAY) } }, { status: 'created', trialDays: { gt: 0 }, createdAt: { lt: new Date(now - 2 * DAY) } }] }] },
      orderBy: { checkedAt: { sort: 'asc', nulls: 'first' } }, take: 50, select: { id: true },
    }) : []));
    for (const r of rows) await checkMembership(this.db, this.mailer, r.id).catch((e) => log.error(e instanceof Error ? e.message : String(e)));
    return rows.length;
  }
}
