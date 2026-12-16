import { describe, expect, it } from 'vitest';
import { invoiceLicences, lastMonths, ownerDashboard, renewalBucket, renewalValuePaise, IFSC_RE, PAN_RE, UPI_RE, PHONE_RE } from './owner-sales';

const now = new Date('2026-12-16T10:00:00Z');
const d = (days: number) => new Date(now.getTime() + days * 86_400_000);
const sub = (o: Partial<Parameters<typeof ownerDashboard>[0]['subs'][number]>) => ({
  tenantId: 't1', tenantName: 'A', isInternal: false, status: 'active', licences: 10, pricePerUserPaise: 100_00, planName: 'Growth', period: 'annual', trialEndsAt: null, currentPeriodEnd: d(100), ...o,
});

describe('owner sales helpers', () => {
  it('lists the last months in IST, oldest first, across a year end', () => {
    expect(lastMonths(now, 3)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(lastMonths(new Date('2027-01-31T20:00:00Z'), 2)).toEqual(['2027-01', '2027-02']); // 1 Feb in IST
    expect(lastMonths(new Date('2027-02-10T00:00:00Z'), 3)).toEqual(['2026-12', '2027-01', '2027-02']);
  });
  it('counts only licence lines on an invoice', () => {
    expect(invoiceLicences([{ kind: 'licence', quantity: 5 }, { kind: 'service', quantity: 1 }, { kind: 'licence', quantity: 3 }])).toBe(8);
    expect(invoiceLicences(null)).toBe(0);
    expect(invoiceLicences([{ kind: 'licence', quantity: 'x' }])).toBe(0);
  });
  it('puts subscriptions in renewal buckets', () => {
    expect(renewalBucket({ phase: 'active', daysLeft: 40 }, false)).toBe('active');
    expect(renewalBucket({ phase: 'active', daysLeft: 30 }, false)).toBe('due30');
    expect(renewalBucket({ phase: 'active', daysLeft: 7 }, false)).toBe('due7');
    expect(renewalBucket({ phase: 'trial', daysLeft: 2 }, true)).toBe('trial');
    expect(renewalBucket({ phase: 'grace', daysLeft: 2 }, false)).toBe('grace');
    expect(renewalBucket({ phase: 'expired', daysLeft: 0 }, true)).toBe('expired');
  });
  it('values a renewal by cycle', () => {
    expect(renewalValuePaise({ licences: 10, pricePerUserPaise: 100_00, period: 'annual' })).toBe(12_000_00);
    expect(renewalValuePaise({ licences: 10, pricePerUserPaise: 100_00, period: 'quarterly' })).toBe(3_000_00);
  });
  it('checks Indian IDs', () => {
    expect(PAN_RE.test('ABCDE1234F')).toBe(true);
    expect(PAN_RE.test('ABCD1234F')).toBe(false);
    expect(IFSC_RE.test('HDFC0001234')).toBe(true);
    expect(IFSC_RE.test('HDFC1001234')).toBe(false);
    expect(UPI_RE.test('ubos.pay@okhdfc')).toBe(true);
    expect(UPI_RE.test('bad upi@x')).toBe(false);
    expect(PHONE_RE.test('+91 98765 43210')).toBe(true);
    expect(PHONE_RE.test('<script>')).toBe(false);
  });
});

describe('owner dashboard', () => {
  const tenants = [
    { id: 'own', name: 'My Co', createdAt: d(-400), isInternal: true },
    { id: 't1', name: 'Alpha', createdAt: d(-200), isInternal: false },
    { id: 't2', name: 'Beta', createdAt: d(-3), isInternal: false },
    { id: 't3', name: 'Gamma', createdAt: d(-1), isInternal: false },
  ];
  const r = ownerDashboard({
    now, graceDays: 7, tenants,
    invoices: [
      { tenantId: 't1', issuedAt: d(-1), taxablePaise: 10_000_00, gstPaise: 1_800_00, totalPaise: 11_800_00, items: [{ kind: 'licence', quantity: 10 }] },
      { tenantId: 't1', issuedAt: d(-30), taxablePaise: 2_000_00, gstPaise: 360_00, totalPaise: 2_360_00, items: [{ kind: 'service', quantity: 1 }] },
      { tenantId: 't2', issuedAt: d(-300), taxablePaise: 5_000_00, gstPaise: 900_00, totalPaise: 5_900_00, items: [{ kind: 'licence', quantity: 4 }] },
      { tenantId: 'own', issuedAt: d(-1), taxablePaise: 99_000_00, gstPaise: 0, totalPaise: 99_000_00, items: [{ kind: 'licence', quantity: 99 }] },
    ],
    subs: [
      sub({ tenantId: 'own', isInternal: true }),
      sub({ tenantId: 't1', currentPeriodEnd: d(5) }),
      sub({ tenantId: 't2', status: 'past_due', currentPeriodEnd: d(-2), licences: 4, planName: 'Business' }),
      sub({ tenantId: 't3', status: 'trialing', trialEndsAt: d(3), currentPeriodEnd: d(3), licences: 5 }),
    ],
    pendingOrders: [{ totalPaise: 1_180_00 }, { totalPaise: 590_00 }],
  });
  it('leaves your own company out of sales', () => {
    expect(r.revenue.allPaise).toBe(17_000_00);
    expect(r.licencesSold.all).toBe(14);
  });
  it('splits revenue by month and financial year', () => {
    expect(r.revenue.monthPaise).toBe(10_000_00);
    expect(r.revenue.prevMonthPaise).toBe(2_000_00);
    expect(r.revenue.fy).toBe('26-27');
    expect(r.revenue.fyPaise).toBe(12_000_00);
    expect(r.revenue.gstFyPaise).toBe(2_160_00);
    expect(r.licencesSold.month).toBe(10);
    expect(r.series).toHaveLength(12);
    expect(r.series[11]).toEqual({ month: '2026-12', revenuePaise: 10_000_00, licences: 10, newOrgs: 2 });
  });
  it('counts active licences, MRR and renewals', () => {
    expect(r.active).toEqual({ paidOrgs: 2, paidLicences: 14, trialOrgs: 1, mrrPaise: 1_000_00, arrPaise: 12_000_00 });
    expect(r.renewals.due7).toEqual({ count: 1, valuePaise: 12_000_00 });
    expect(r.renewals.due30.count).toBe(1);
    expect(r.renewals.grace).toBe(1);
    expect(r.renewals.trialsEnding7).toBe(1);
    expect(r.planMix[0]).toEqual({ plan: 'Growth', orgs: 1, licences: 10 });
  });
  it('shows conversion, top customers and money waiting', () => {
    expect(r.conversion).toEqual({ orgs: 3, paidEver: 2, pct: 66.7 });
    expect(r.topCustomers.map((c) => c.name)).toEqual(['Alpha', 'Beta']);
    expect(r.pending).toEqual({ count: 2, totalPaise: 1_770_00 });
  });
});
