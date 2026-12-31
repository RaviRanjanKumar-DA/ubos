/**
 * Platform Owner panel: licence sales dashboard and licence renewal buckets. Pure functions (no database), so the
 * numbers on the dashboard, in the Licences list and in the owner's daily email all come from one place.
 * Money is in paise; revenue means the taxable value (before GST) of paid UBOS invoices.
 */
import { istClock } from './attendance';
import { BILLING_CYCLE, BILLING_CYCLES } from './checkout';
import { financialYear } from './gst';
import { billingState, type BillingState } from './lifecycle';
export { IFSC_RE } from './payroll';

export const OWNER_CYCLE_MONTHS: Record<string, number> = Object.fromEntries(BILLING_CYCLES.map((c) => [c, BILLING_CYCLE[c].months]));

export interface SaleInvoice { tenantId: string; issuedAt: Date; taxablePaise: number; gstPaise: number; totalPaise: number; items: unknown }
export interface SaleSub { tenantId: string; tenantName: string; isInternal: boolean; status: string; licences: number; pricePerUserPaise: number; planName: string; period: string; trialEndsAt: Date | null; currentPeriodEnd: Date }
export interface SaleTenant { id: string; name: string; createdAt: Date; isInternal: boolean }

export type RenewalBucket = 'trial' | 'active' | 'due30' | 'due7' | 'grace' | 'expired';

/** Where a subscription stands for renewal follow-up: ending within 7 or 30 days, in grace days, or paused. */
export function renewalBucket(st: Pick<BillingState, 'phase' | 'daysLeft'>, trial: boolean): RenewalBucket {
  if (st.phase === 'grace') return 'grace';
  if (st.phase === 'expired') return 'expired';
  if (trial) return 'trial';
  if (st.daysLeft <= 7) return 'due7';
  if (st.daysLeft <= 30) return 'due30';
  return 'active';
}

/** What renewing this subscription for one more cycle is worth, before GST (list price × licences × months). */
export function renewalValuePaise(s: Pick<SaleSub, 'licences' | 'pricePerUserPaise' | 'period'>) {
  return s.licences * s.pricePerUserPaise * (OWNER_CYCLE_MONTHS[s.period] ?? 12);
}

/** Licence quantity on one invoice (licence lines only). */
export function invoiceLicences(items: unknown): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((n: number, i) => {
    const line = i as { kind?: unknown; quantity?: unknown };
    return n + (line?.kind === 'licence' && typeof line.quantity === 'number' && Number.isFinite(line.quantity) ? line.quantity : 0);
  }, 0);
}

/** The last `count` IST months ending with the month of `now`, oldest first: ['2026-01', …, '2026-12']. */
export function lastMonths(now: Date, count: number): string[] {
  const [y, m] = istClock(now).day.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`);
  }
  return out;
}

export interface OwnerDashboard {
  revenue: { monthPaise: number; prevMonthPaise: number; fyPaise: number; allPaise: number; gstFyPaise: number; fy: string };
  licencesSold: { month: number; fy: number; all: number };
  series: { month: string; revenuePaise: number; licences: number; newOrgs: number }[];
  active: { paidOrgs: number; paidLicences: number; trialOrgs: number; mrrPaise: number; arrPaise: number };
  conversion: { orgs: number; paidEver: number; pct: number };
  renewals: { due7: { count: number; valuePaise: number }; due30: { count: number; valuePaise: number }; grace: number; expired: number; trialsEnding7: number };
  planMix: { plan: string; orgs: number; licences: number }[];
  topCustomers: { tenantId: string; name: string; revenuePaise: number }[];
  pending: { count: number; totalPaise: number };
}

/** Everything on the owner's sales dashboard. Your own company (internal) is left out of sales and renewals. */
export function ownerDashboard(input: { invoices: SaleInvoice[]; subs: SaleSub[]; tenants: SaleTenant[]; pendingOrders: { totalPaise: number }[]; graceDays: number; now?: Date }): OwnerDashboard {
  const now = input.now ?? new Date();
  const month = istClock(now).day.slice(0, 7);
  const months = lastMonths(now, 12);
  const prevMonth = lastMonths(now, 2)[0];
  const fy = financialYear(now);
  const internal = new Set(input.tenants.filter((t) => t.isInternal).map((t) => t.id));
  const names = new Map(input.tenants.map((t) => [t.id, t.name]));
  const invoices = input.invoices.filter((i) => !internal.has(i.tenantId));

  const revenue = { monthPaise: 0, prevMonthPaise: 0, fyPaise: 0, allPaise: 0, gstFyPaise: 0, fy };
  const licencesSold = { month: 0, fy: 0, all: 0 };
  const byMonth = new Map(months.map((m) => [m, { month: m, revenuePaise: 0, licences: 0, newOrgs: 0 }]));
  const byTenant = new Map<string, number>();
  for (const inv of invoices) {
    const m = istClock(inv.issuedAt).day.slice(0, 7);
    const qty = invoiceLicences(inv.items);
    revenue.allPaise += inv.taxablePaise;
    licencesSold.all += qty;
    if (m === month) { revenue.monthPaise += inv.taxablePaise; licencesSold.month += qty; }
    if (m === prevMonth) revenue.prevMonthPaise += inv.taxablePaise;
    if (financialYear(inv.issuedAt) === fy) { revenue.fyPaise += inv.taxablePaise; revenue.gstFyPaise += inv.gstPaise; licencesSold.fy += qty; }
    const row = byMonth.get(m);
    if (row) { row.revenuePaise += inv.taxablePaise; row.licences += qty; }
    byTenant.set(inv.tenantId, (byTenant.get(inv.tenantId) ?? 0) + inv.taxablePaise);
  }
  const customers = input.tenants.filter((t) => !t.isInternal);
  for (const t of customers) {
    const row = byMonth.get(istClock(t.createdAt).day.slice(0, 7));
    if (row) row.newOrgs++;
  }

  const active = { paidOrgs: 0, paidLicences: 0, trialOrgs: 0, mrrPaise: 0, arrPaise: 0 };
  const renewals = { due7: { count: 0, valuePaise: 0 }, due30: { count: 0, valuePaise: 0 }, grace: 0, expired: 0, trialsEnding7: 0 };
  const plans = new Map<string, { plan: string; orgs: number; licences: number }>();
  for (const s of input.subs) {
    if (s.isInternal) continue;
    const trial = s.status === 'trialing';
    const st = billingState(s, input.graceDays, now);
    const bucket = renewalBucket(st, trial);
    if (bucket === 'grace') renewals.grace++;
    else if (bucket === 'expired') renewals.expired++;
    else if (trial) { active.trialOrgs++; if (st.daysLeft <= 7) renewals.trialsEnding7++; }
    if (!trial && (st.phase === 'active' || st.phase === 'grace') && s.status !== 'cancelled') {
      active.paidOrgs++;
      active.paidLicences += s.licences;
      if (st.phase === 'active') active.mrrPaise += s.licences * s.pricePerUserPaise;
      const p = plans.get(s.planName) ?? { plan: s.planName, orgs: 0, licences: 0 };
      p.orgs++; p.licences += s.licences;
      plans.set(s.planName, p);
    }
    if (bucket === 'due7' || bucket === 'due30') {
      // "due30" counts everything ending within 30 days, the 7-day ones included.
      const v = renewalValuePaise(s);
      renewals.due30.count++; renewals.due30.valuePaise += v;
      if (bucket === 'due7') { renewals.due7.count++; renewals.due7.valuePaise += v; }
    }
  }
  active.arrPaise = active.mrrPaise * 12;
  const paidEver = new Set(invoices.map((i) => i.tenantId)).size;

  return {
    revenue,
    licencesSold,
    series: months.map((m) => byMonth.get(m)!),
    active,
    conversion: { orgs: customers.length, paidEver, pct: customers.length ? Math.round((paidEver / customers.length) * 1000) / 10 : 0 },
    renewals,
    planMix: [...plans.values()].sort((a, b) => b.licences - a.licences),
    topCustomers: [...byTenant.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([tenantId, revenuePaise]) => ({ tenantId, name: names.get(tenantId) ?? '—', revenuePaise })),
    pending: { count: input.pendingOrders.length, totalPaise: input.pendingOrders.reduce((n, o) => n + o.totalPaise, 0) },
  };
}

/** Customer contact/billing checks used by the owner panel. */
export const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
export const UPI_RE = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;
export const BANK_ACCOUNT_RE = /^\d{6,18}$/;
export const PHONE_RE = /^\+?[0-9][0-9 -]{6,18}[0-9]$/;
