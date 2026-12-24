import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { GST_RATES_BP, MEMBERSHIP_EVERIES, MEMBERSHIP_LIMITS, MEMBERSHIP_LIVE, membershipEnded, membershipTerms, perMonth, slugify, type MembershipEvery, type MembershipStatus } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { checkHuman } from '../../common/bot-guard';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { intakeLead } from '../../common/lead-intake';
import { scopeFilter } from '../../common/scope';
import { controller, param, query } from '../../http/router';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { billCharge, checkMembership, endMembership, gateway, joinUrl, linkUntil, rupees, startMembership } from './membership-core';

const VIEW = 'finance.invoice.view', WORK = 'finance.invoice.manage', ISSUE = 'finance.invoice.issue';
const PlanFields = z.object({
  packageId: z.string().uuid(), name: z.string().trim().min(2).max(100), description: z.string().trim().max(2000).nullable().optional(),
  pricePaise: z.number().int().min(MEMBERSHIP_LIMITS.minPaise).max(MEMBERSHIP_LIMITS.maxPaise).refine((n) => n % 100 === 0, 'Use whole rupees'),
  every: z.enum(MEMBERSHIP_EVERIES).default('monthly'), cycles: z.number().int().min(2).max(520).nullable().optional(), trialDays: z.number().int().min(0).max(MEMBERSHIP_LIMITS.maxTrialDays).default(0), graceDays: z.number().int().min(0).max(MEMBERSHIP_LIMITS.maxGraceDays).default(3), isOpen: z.boolean().default(false),
}).strict();
const Add = z.object({ planId: z.string().uuid(), customerId: z.string().uuid(), sendEmail: z.boolean().default(false) }).strict();
const ListQ = z.object({ planId: z.string().uuid().optional(), state: z.enum(['running', 'failing', 'waiting', 'ended']).optional(), q: z.string().trim().max(80).optional() });
const Reason = z.object({ reason: z.string().trim().max(300).nullable().optional() });
const Join = z.object({ name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(8).max(20), email: z.string().trim().toLowerCase().email().max(160), agreed: z.literal(true, { message: 'Tick the box to agree to the payments' }), website: z.string().max(200).optional() });

const STATES: Record<string, MembershipStatus[]> = { running: ['authenticated', 'active', 'paused'], failing: ['pending', 'halted'], waiting: ['new', 'created'], ended: ['cancelled', 'completed', 'expired'] };
type PlanRow = Prisma.MembershipPlanGetPayload<{ include: { package: { select: { id: true; name: true; accessKind: true; gstRate: true; isArchived: true } } } }>;
const WITH_PACKAGE = { package: { select: { id: true, name: true, accessKind: true, gstRate: true, isArchived: true } } } satisfies Prisma.MembershipPlanInclude;

/** Plans and members of a business line. Members follow the same rules as invoices: who sees the lead, sees the member. */
export class MembershipsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }
  private planView({ providerPlanId: _p, providerKeyId: _k, createdById: _c, tenantId: _t, ...p }: PlanRow) { return { ...p, joinUrl: joinUrl(ctx().tenant!.slug, p.slug) }; }
  private async plan(tx: Tx, id: string) {
    const p = await tx.membershipPlan.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false }, include: WITH_PACKAGE });
    if (!p) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Membership plan not found' });
    return p;
  }
  private async product(tx: Tx, id: string) {
    const p = await tx.package.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false } });
    if (!p) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Choose a product of this business line' });
    if (!(GST_RATES_BP as readonly number[]).includes(Math.round(Number(p.gstRate) * 100))) throw new BadRequestException({ code: 'GST_RATE', message: 'The GST rate of the product is not a valid rate' });
  }
  private async ready(tx: Tx, isOpen: boolean) {
    if (!(await tx.billingProfile.findUnique({ where: { workspaceId: this.ws() }, select: { id: true } }))) throw new BadRequestException({ code: 'NO_BILLING_PROFILE', message: 'Add your billing details first (Invoices → Billing details)' });
    if (isOpen && !(await gateway(tx))) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Razorpay is not connected (Integrations → Razorpay)' });
  }

  plans() {
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const [plans, counts, products, billing] = await Promise.all([
        tx.membershipPlan.findMany({ where: { workspaceId, isArchived: false }, include: WITH_PACKAGE, orderBy: { createdAt: 'asc' } }),
        tx.membership.groupBy({ by: ['planId'], where: { workspaceId, status: { in: MEMBERSHIP_LIVE } }, _count: true }),
        tx.package.findMany({ where: { workspaceId, isArchived: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, accessKind: true, gstRate: true } }),
        tx.billingProfile.findUnique({ where: { workspaceId }, select: { id: true } }),
      ]);
      const n = new Map(counts.map((c) => [c.planId, c._count]));
      return { plans: plans.map((p) => ({ ...this.planView(p), members: n.get(p.id) ?? 0 })), products, connected: !!(await gateway(tx)), hasBilling: !!billing, canEdit: !!auth().permissions[ISSUE], canWork: !!auth().permissions[WORK] };
    });
  }

  createPlan(body: unknown) {
    const input = parse(PlanFields, body);
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      await this.product(tx, input.packageId);
      await this.ready(tx, input.isOpen);
      if ((await tx.membershipPlan.count({ where: { workspaceId, isArchived: false } })) >= MEMBERSHIP_LIMITS.plans) throw new BadRequestException({ code: 'TOO_MANY', message: 'Remove a plan you no longer use first' });
      const p = await tx.membershipPlan.create({ data: { ...input, tenantId: tenantId(), workspaceId, slug: `${slugify(input.name).slice(0, 40)}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}`, createdById: auth().userId }, include: WITH_PACKAGE });
      await this.db.audit(tx, { workspaceId, entity: 'membership_plan', entityId: p.id, action: 'membership_plan.created', newValue: input });
      return this.planView(p);
    });
  }

  /** A new price counts for new members only: what someone agreed to pay is never changed behind their back. */
  updatePlan(id: string, body: unknown) {
    const input = parsePatch(PlanFields.partial(), body);
    return this.db.tenant(async (tx) => {
      const before = await this.plan(tx, id);
      if (input.packageId && input.packageId !== before.packageId) {
        await this.product(tx, input.packageId);
        if (await tx.membership.count({ where: { planId: id, status: { in: [...MEMBERSHIP_LIVE, 'created'] } } })) throw new BadRequestException({ code: 'HAS_MEMBERS', message: 'This plan has members, so its product cannot change. Make a new plan.' });
      }
      if (input.isOpen) await this.ready(tx, true);
      const again = (['pricePaise', 'every', 'name'] as const).some((k) => input[k] !== undefined && input[k] !== before[k]);
      const p = await tx.membershipPlan.update({ where: { id }, data: { ...input, ...(again ? { providerPlanId: null } : {}) }, include: WITH_PACKAGE });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'membership_plan', entityId: id, action: 'membership_plan.updated', oldValue: Object.fromEntries(Object.keys(input).map((k) => [k, before[k as keyof typeof before]])), newValue: input });
      return this.planView(p);
    });
  }

  archivePlan(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.plan(tx, id);
      if (await tx.membership.count({ where: { planId: id, status: { in: MEMBERSHIP_LIVE } } })) throw new BadRequestException({ code: 'HAS_MEMBERS', message: 'This plan still has members. Close its page instead, or cancel the members first.' });
      await tx.membershipPlan.update({ where: { id }, data: { isArchived: true, isOpen: false } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'membership_plan', entityId: id, action: 'membership_plan.archived', newValue: { name: p.name } });
      return { ok: true };
    });
  }

  private async find(tx: Tx, id: string, perm: string) {
    const m = await tx.membership.findFirst({ where: { id, workspaceId: this.ws() }, include: { plan: { select: { id: true, name: true, packageId: true } } } });
    const lead = m ? await tx.lead.findFirst({ where: { AND: [{ id: m.leadId }, await scopeFilter(tx, perm as never)] }, select: { id: true } }) : null;
    if (!m || !lead) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found' });
    return m;
  }

  list(q: unknown) {
    const f = parse(ListQ, q);
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const mine = (await tx.membership.findMany({ where: { workspaceId, ...(f.planId ? { planId: f.planId } : {}) }, orderBy: { createdAt: 'desc' }, take: 5000, include: { plan: { select: { name: true } } } }));
      const leads = new Set((await tx.lead.findMany({ where: { AND: [{ id: { in: [...new Set(mine.map((m) => m.leadId))] } }, await scopeFilter(tx, VIEW as never)] }, select: { id: true } })).map((l) => l.id));
      const rows = mine.filter((m) => leads.has(m.leadId));
      const people = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((m) => m.customerId) } }, select: { id: true, name: true, code: true, mobile: true, email: true } })).map((c) => [c.id, c]));
      const running = rows.filter((m) => STATES.running.includes(m.status as MembershipStatus) || m.status === 'pending');
      const month = new Date(Date.now() - 30 * 86_400_000);
      const text = f.q?.toLowerCase();
      const shown = rows.filter((m) => {
        const c = people.get(m.customerId);
        return (!f.state || STATES[f.state].includes(m.status as MembershipStatus)) && (!text || [c?.name, c?.code, c?.mobile, c?.email].some((v) => v?.toLowerCase().includes(text)));
      });
      return {
        stats: { running: running.length, perMonthPaise: running.reduce((n, m) => n + perMonth(m.pricePaise, m.every as MembershipEvery), 0), failing: rows.filter((m) => STATES.failing.includes(m.status as MembershipStatus)).length, leftIn30Days: rows.filter((m) => m.startedAt && m.status === 'cancelled' && m.endedAt && m.endedAt > month).length },
        rows: shown.slice(0, 500).map((m) => ({ id: m.id, plan: m.plan.name, customer: people.get(m.customerId) ?? null, status: m.status, pricePaise: m.pricePaise, every: m.every, paidCount: m.paidCount, nextChargeAt: m.nextChargeAt, paidUntil: m.paidUntil, createdAt: m.createdAt })),
      };
    });
  }

  get(id: string) {
    return this.db.tenant(async (tx) => {
      const m = await this.find(tx, id, VIEW);
      const [customer, charges, access] = await Promise.all([
        tx.customer.findUniqueOrThrow({ where: { id: m.customerId }, select: { id: true, name: true, code: true, mobile: true, email: true } }),
        tx.membershipCharge.findMany({ where: { membershipId: id }, orderBy: { paidAt: 'desc' }, take: 200 }),
        m.accessId ? tx.customerAccess.findUnique({ where: { id: m.accessId }, select: { status: true, expiresAt: true } }) : null,
      ]);
      const bills = new Map((await tx.invoice.findMany({ where: { id: { in: charges.map((c) => c.invoiceId).filter(Boolean) as string[] } }, select: { id: true, number: true } })).map((i) => [i.id, i.number]));
      return {
        id: m.id, plan: m.plan, customer, leadId: m.leadId, status: m.status, pricePaise: m.pricePaise, every: m.every, cycles: m.cycles, trialDays: m.trialDays, source: m.source, consentAt: m.consentAt, startedAt: m.startedAt, paidUntil: m.paidUntil, nextChargeAt: m.nextChargeAt, paidCount: m.paidCount, failedAt: m.failedAt,
        endedAt: m.endedAt, endedBy: m.endedBy, endReason: m.endReason, createdAt: m.createdAt, url: ['created', 'pending', 'halted'].includes(m.status) ? m.url : null, urlUntil: m.status === 'created' ? linkUntil(m) : null, access,
        charges: charges.map((c) => ({ id: c.id, amountPaise: c.amountPaise, paymentId: c.paymentId, periodStart: c.periodStart, periodEnd: c.periodEnd, paidAt: c.paidAt, invoiceId: c.invoiceId, invoiceNumber: bills.get(c.invoiceId ?? '') ?? null, problem: c.problem })),
        canWork: !!auth().permissions[WORK], canBill: !!auth().permissions[ISSUE],
      };
    });
  }

  /** People who can become a member: customers with a lead in this business line that this person may bill. */
  candidates(q?: string) {
    const text = parse(z.string().trim().max(80).default(''), q);
    if (text.length < 2) return [];
    return this.db.tenant(async (tx) => {
      const digits = text.replace(/\D/g, '');
      return tx.customer.findMany({
        where: { AND: [{ mergedIntoId: null, erasedAt: null, leads: { some: { AND: [{ workspaceId: this.ws() }, await scopeFilter(tx, WORK as never)] } } }, { OR: [{ name: { contains: text, mode: 'insensitive' } }, { code: { equals: text, mode: 'insensitive' } }, { email: { contains: text, mode: 'insensitive' } }, ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : [])] }] },
        orderBy: { name: 'asc' }, take: 20, select: { id: true, code: true, name: true, mobile: true, email: true },
      });
    });
  }

  async add(body: unknown) {
    const input = parse(Add, body);
    const { leadId } = await this.db.tenant(async (tx) => {
      await this.plan(tx, input.planId);
      await this.ready(tx, true);
      const lead = await tx.lead.findFirst({ where: { AND: [{ customerId: input.customerId, workspaceId: this.ws(), customer: { mergedIntoId: null, erasedAt: null } }, await scopeFilter(tx, WORK as never)] }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (!lead) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
      return { leadId: lead.id };
    });
    const m = await startMembership(this.db, { planId: input.planId, customerId: input.customerId, leadId, source: 'staff', userId: auth().userId, consent: false });
    const sent = input.sendEmail ? await this.mailLink(m.id) : false;
    return { id: m.id, url: m.url, sent };
  }

  private async mailLink(id: string) {
    const { m, email, name } = await this.db.tenant(async (tx) => {
      const m = await tx.membership.findUniqueOrThrow({ where: { id }, include: { plan: true } });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: m.customerId }, select: { name: true, email: true } });
      return { m, ...c };
    });
    if (!email || !m.url) return false;
    const terms = membershipTerms({ price: rupees(m.pricePaise), every: m.every as MembershipEvery, cycles: m.cycles, trialDays: m.trialDays });
    const until = linkUntil(m).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
    return this.mailer.send(email, `Start your membership: ${m.plan.name}`, [`Hello ${name},`, '', `Open this page to start your membership ${m.plan.name}:`, m.url, '', terms, ...(m.status === 'created' ? [`The page is open until ${until}.`] : []), '', 'Thank you,', ctx().tenant!.name].join('\n')).then(() => true, () => false);
  }

  async sendLink(id: string) {
    const m = await this.db.tenant((tx) => this.find(tx, id, WORK));
    if (!['created', 'halted'].includes(m.status) || !m.url) throw new BadRequestException({ code: 'NO_LINK', message: 'There is nothing for this member to approve now' });
    rateLimit(`membership-mail:${id}`, 3);
    if (!(await this.mailLink(id))) throw new BadRequestException({ code: 'NOT_SENT', message: 'The email could not be sent. Check the email address of this customer.' });
    return { ok: true };
  }

  async cancel(id: string, body: unknown) {
    const { reason } = parse(Reason, body ?? {});
    await this.db.tenant((tx) => this.find(tx, id, WORK));
    await endMembership(this.db, id, 'staff', reason || null);
    return { ok: true };
  }

  async check(id: string) {
    await this.db.tenant((tx) => this.find(tx, id, WORK));
    rateLimit(`membership-check:${id}`, 6);
    return checkMembership(this.db, this.mailer, id);
  }

  async bill(id: string, chargeId: string) {
    await this.db.tenant(async (tx) => {
      await this.find(tx, id, ISSUE);
      if (!(await tx.membershipCharge.findFirst({ where: { id: chargeId, membershipId: id }, select: { id: true } }))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found' });
    });
    const why = await billCharge(this.db, chargeId);
    if (why) throw new BadRequestException({ code: 'NOT_BILLED', message: why });
    return { ok: true };
  }
}

/** Routes of MembershipsController (Express). */
export const MembershipsRoutes = controller({ prefix: 'api/v1/memberships', feature: 'svc.memberships', create: (get) => new MembershipsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('plans', { perm: VIEW }, () => c.plans());
  r.post('plans', { perm: ISSUE }, (req) => c.createPlan(req.body));
  r.patch('plans/:id', { perm: ISSUE }, (req) => c.updatePlan(param(req, 'id'), req.body));
  r.post('plans/:id/archive', { perm: ISSUE, status: 200 }, (req) => c.archivePlan(param(req, 'id')));
  r.get('candidates', { perm: WORK }, (req) => c.candidates(query(req, 'q')));
  r.get('', { perm: VIEW }, (req) => c.list(query(req)));
  r.post('', { perm: WORK }, (req) => c.add(req.body));
  r.get(':id', { perm: VIEW }, (req) => c.get(param(req, 'id')));
  r.post(':id/send-link', { perm: WORK, status: 200 }, (req) => c.sendLink(param(req, 'id')));
  r.post(':id/cancel', { perm: WORK, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.post(':id/check', { perm: WORK, status: 200 }, (req) => c.check(param(req, 'id')));
  r.post(':id/charges/:chargeId/bill', { perm: ISSUE, status: 200 }, (req) => c.bill(param(req, 'id'), param(req, 'chargeId')));
});

/** The public join page (/join/<org>/<slug>). */
export class PublicMembershipsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private async open(tx: Tx, slug: string) {
    const p = await tx.membershipPlan.findFirst({ where: { slug, isArchived: false, isOpen: true } });
    if (!p || !(await gateway(tx))) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'This membership is not available' });
    return p;
  }

  page(org: string, slug: string) {
    return asTenantWith('svc.memberships', this.db, org, (t) => this.db.tenant(async (tx) => {
      const p = await this.open(tx, slug);
      return { organization: t.name, name: p.name, description: p.description, pricePaise: p.pricePaise, every: p.every, cycles: p.cycles, trialDays: p.trialDays };
    }));
  }

  join(org: string, slug: string, body: unknown, ip: string) {
    const input = parse(Join, body);
    return asTenantWith('svc.memberships', this.db, org, async (t) => {
      rateLimit(`join:${t.id}:${ip}`, 10);
      if (input.website || (await checkHuman(body, ip, `join:${t.id}`)) === 'bot') return { ok: true, message: 'Thank you' }; // a bot: hidden field filled or sent too fast
      const who = await this.db.tenant(async (tx) => {
        const p = await this.open(tx, slug);
        const lead = await intakeLead(tx, t.id, p.workspaceId, { name: input.name, mobile: input.mobile, email: input.email, source: 'membership', remark: `Wants to join ${p.name}` }, 'add_remark', 'membership page');
        if (lead.errors.length || !lead.leadId || !lead.customerId) throw new BadRequestException({ code: 'INVALID_DETAILS', message: lead.errors.join('; ') || 'Please check your details and try again.' });
        rateLimit(`join:${t.id}:${lead.customerId}`, 5);
        // Someone who already pays is not told so here (anyone can type a mobile number): the owner of the address is.
        const has = await tx.membership.count({ where: { planId: p.id, customerId: lead.customerId, status: { in: MEMBERSHIP_LIVE } } });
        const c = has ? await tx.customer.findUniqueOrThrow({ where: { id: lead.customerId }, select: { name: true, email: true } }) : null;
        return { p, leadId: lead.leadId, customerId: lead.customerId, c };
      });
      if (who.c) {
        if (who.c.email) await this.mailer.send(who.c.email, `You already have this membership: ${who.p.name}`, [`Hello ${who.c.name},`, '', `Someone filled in the form for ${who.p.name} with your details. You already have this membership, so nothing new was started and nothing more is taken.`, '', 'Thank you,', t.name].join('\n')).catch(() => undefined);
        return { ok: true, message: 'Thank you. Please check your email for the next step.' };
      }
      const m = await startMembership(this.db, { planId: who.p.id, customerId: who.customerId, leadId: who.leadId, source: 'page', userId: who.p.createdById, consent: true });
      return { ok: true, payUrl: m.url };
    });
  }
}

/** Routes of PublicMembershipsController (Express). */
export const PublicMembershipsRoutes = controller({ prefix: 'public/memberships', create: (get) => new PublicMembershipsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get(':org/:slug', {}, (req) => c.page(param(req, 'org'), param(req, 'slug')));
  r.post(':org/:slug/join', { status: 200 }, (req) => c.join(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
});

/** The signed-in customer's own memberships, for the customer portal. */
export async function customerMemberships(tx: Tx, customerId: string) {
  const rows = await tx.membership.findMany({ where: { customerId, startedAt: { not: null } }, orderBy: { createdAt: 'desc' }, take: 50, include: { plan: { select: { name: true } } } });
  return rows.map((m) => ({ id: m.id, name: m.plan.name, status: m.status, pricePaise: m.pricePaise, every: m.every, nextChargeAt: m.nextChargeAt, paidUntil: m.paidUntil, endedAt: m.endedAt, payUrl: m.status === 'halted' ? m.url : null, canCancel: !membershipEnded(m.status) }));
}
