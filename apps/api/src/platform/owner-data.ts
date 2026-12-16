import type { PrismaClient } from '@ubos/database';
import { billingState, istClock, ownerDashboard, renewalBucket, renewalValuePaise, type RenewalBucket } from '@ubos/shared';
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
  return { asOf: now, today: istClock(now).day, ...ownerDashboard({ invoices, subs, tenants, pendingOrders, graceDays: s.graceDays, now }) };
}
