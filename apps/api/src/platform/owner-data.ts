import type { PrismaClient } from '@ubos/database';
import { billingState, istClock, ownerDashboard, renewalBucket, renewalValuePaise, salesFunnel, salesSource, salesStage, type Attribution, type RenewalBucket, type SalesStage } from '@ubos/shared';
import { platformSettings } from './billing-lifecycle';

export interface LicenceRow {
  tenantId: string; name: string; slug: string; status: string; plan: string; planCode: string; licences: number; usedUsers: number; period: string;
  subscriptionStatus: string; endsAt: Date; phase: string; daysLeft: number; bucket: RenewalBucket; renewalValuePaise: number; lastReminderAt: Date | null;
}

/** Every customer organization's licence: plan, seats used, end date, renewal bucket. Your own company is left out. */
export async function licenceRows(p: PrismaClient, now = new Date()): Promise<LicenceRow[]> {
  const s = await platformSettings(p);
  const tenants = await p.tenant.findMany({
    where: { isInternal: false, sandboxOfId: null },
    orderBy: { createdAt: 'asc' },
    include: { subscriptions: { include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' }, take: 1 }, _count: { select: { users: { where: { isActive: true } } } } },
  });
  const marks = tenants.length ? await p.reminderMark.groupBy({ by: ['tenantId'], where: { tenantId: { in: tenants.map((t) => t.id) }, key: { startsWith: 'billing:' } }, _max: { createdAt: true } }) : [];
  const last = new Map(marks.map((m) => [m.tenantId, m._max.createdAt]));
  const rows: LicenceRow[] = [];
  for (const t of tenants) {
    const sub = t.subscriptions[0];
    if (!sub) continue;
    const trial = sub.status === 'trialing';
    const st = billingState(sub, s.graceDays, now);
    rows.push({
      tenantId: t.id, name: t.name, slug: t.slug, status: t.status, plan: sub.plan.name, planCode: sub.plan.code, licences: sub.licences, usedUsers: t._count.users, period: sub.period,
      subscriptionStatus: sub.status, endsAt: st.endsAt, phase: st.phase, daysLeft: st.daysLeft, bucket: renewalBucket(st, trial),
      renewalValuePaise: trial ? 0 : renewalValuePaise({ licences: sub.licences, pricePerUserPaise: sub.plan.pricePerUserPaise, period: sub.period }), lastReminderAt: last.get(t.id) ?? null,
    });
  }
  return rows.sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime());
}

/** Sales dashboard numbers (see ownerDashboard in @ubos/shared). */
export async function dashboardData(p: PrismaClient, now = new Date()) {
  const s = await platformSettings(p);
  const [invoices, tenants, pendingOrders] = await Promise.all([
    p.platformInvoice.findMany({ where: { status: { not: 'void' } }, select: { tenantId: true, issuedAt: true, taxablePaise: true, gstPaise: true, totalPaise: true, items: true } }),
    p.tenant.findMany({ where: { sandboxOfId: null }, select: { id: true, name: true, createdAt: true, isInternal: true, subscriptions: { include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' }, take: 1 } } }),
    p.tenantOrder.findMany({ where: { status: 'pending' }, select: { totalPaise: true } }),
  ]);
  const subs = tenants.flatMap((t) => t.subscriptions.map((x) => ({
    tenantId: t.id, tenantName: t.name, isInternal: t.isInternal, status: x.status, licences: x.licences, pricePerUserPaise: x.plan.pricePerUserPaise, planName: x.plan.name, period: x.period, trialEndsAt: x.trialEndsAt, currentPeriodEnd: x.currentPeriodEnd,
  })));
  return { asOf: now, today: istClock(now).day, ...ownerDashboard({ invoices, subs, tenants, pendingOrders, graceDays: s.graceDays, now }), funnel: await websiteFunnel(p, now) };
}

export interface SalesLeadRow {
  id: string; email: string; name: string | null; phone: string | null; company: string | null;
  tenant: { id: string; name: string; slug: string } | null; stage: SalesStage; plan: string | null; endsAt: Date | null; paidPaise: number;
  followStatus: string; note: string | null; nextFollowUpAt: Date | null; source: string; attribution: Attribution | null;
  codeRequests: number; createdAt: Date; lastSeenAt: Date;
}

/**
 * Organizations that signed up on the website before the sales list existed get a lead too (their first admin's
 * email and name), so nobody who signed up is missing from the list.
 */
async function linkOlderSignups(p: PrismaClient) {
  const missing = await p.tenant.findMany({ where: { signedUpVia: 'self_serve', isInternal: false, sandboxOfId: null, salesLead: null }, select: { id: true, name: true, createdAt: true }, take: 200 });
  for (const t of missing) {
    const admin = await p.user.findFirst({ where: { tenantId: t.id }, orderBy: { createdAt: 'asc' }, select: { name: true, email: true, mobile: true } });
    if (!admin?.email) continue;
    const email = admin.email.trim().toLowerCase();
    const had = await p.salesLead.findUnique({ where: { email } });
    if (had?.tenantId) continue; // the same person also signed up another organization
    const data = { name: had?.name ?? admin.name, phone: had?.phone ?? admin.mobile ?? null, company: had?.company ?? t.name, tenantId: t.id };
    await p.salesLead.upsert({ where: { email }, create: { email, ...data, createdAt: t.createdAt, lastSeenAt: t.createdAt }, update: data }).catch(() => undefined);
  }
}

/** Everyone who started a sign-up on the website, newest first, with paid / trial / lapsed worked out live. */
export async function salesLeadRows(p: PrismaClient, now = new Date()): Promise<SalesLeadRow[]> {
  await linkOlderSignups(p);
  const s = await platformSettings(p);
  const leads = await p.salesLead.findMany({
    orderBy: { lastSeenAt: 'desc' }, take: 2000,
    include: { tenant: { select: { id: true, name: true, slug: true, status: true, subscriptions: { include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' }, take: 1 } } } },
  });
  const ids = leads.flatMap((l) => (l.tenantId ? [l.tenantId] : []));
  const paid = ids.length ? await p.platformInvoice.groupBy({ by: ['tenantId'], where: { tenantId: { in: ids }, status: { not: 'void' }, totalPaise: { gt: 0 } }, _count: { _all: true }, _sum: { taxablePaise: true } }) : [];
  const paidBy = new Map(paid.map((x) => [x.tenantId, x]));
  return leads.map((l) => {
    const sub = l.tenant?.subscriptions[0];
    const st = sub ? billingState(sub, s.graceDays, now) : null;
    const inv = l.tenantId ? paidBy.get(l.tenantId) : undefined;
    const stage = salesStage({ hasTenant: !!l.tenant, paidInvoices: inv?._count._all ?? 0, subscriptionStatus: sub?.status ?? null, tenantStatus: l.tenant?.status ?? null, endsAt: st?.endsAt ?? null }, now);
    const attribution = (l.attribution ?? null) as Attribution | null;
    return {
      id: l.id, email: l.email, name: l.name, phone: l.phone, company: l.company,
      tenant: l.tenant ? { id: l.tenant.id, name: l.tenant.name, slug: l.tenant.slug } : null, stage, plan: sub?.plan.name ?? null, endsAt: st?.endsAt ?? null, paidPaise: inv?._sum.taxablePaise ?? 0,
      followStatus: l.followStatus, note: l.note, nextFollowUpAt: l.nextFollowUpAt, source: salesSource(attribution), attribution,
      codeRequests: l.codeRequests, createdAt: l.createdAt, lastSeenAt: l.lastSeenAt,
    };
  });
}

/**
 * Visitors → sign-ups → trials → paid. Visitors come from the website tracking of your own company's workspace
 * (Tenant #1, set up in /app/tracking and on the website); only counts are read, nothing about the person.
 */
export async function websiteFunnel(p: PrismaClient, now = new Date()) {
  const own = await p.tenant.findMany({ where: { isInternal: true, sandboxOfId: null }, select: { id: true } });
  const ids = own.map((t) => t.id);
  const sites = ids.length ? await p.trackingSite.count({ where: { tenantId: { in: ids }, isActive: true } }) : 0;
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const visitors = sites ? { last30: await p.visitor.count({ where: { tenantId: { in: ids }, firstSeenAt: { gte: since } } }), all: await p.visitor.count({ where: { tenantId: { in: ids } } }) } : null;
  return salesFunnel(await salesLeadRows(p, now), visitors, now);
}
