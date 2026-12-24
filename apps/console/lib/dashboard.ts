/** The owner dashboard's numbers (GET /platform/v1/dashboard, built by ownerDashboard in @ubos/shared). */
export const DASHBOARD_PATH = '/platform/v1/dashboard';
export interface Dash {
  today: string;
  revenue: { monthPaise: number; prevMonthPaise: number; fyPaise: number; allPaise: number; gstFyPaise: number; fy: string };
  licencesSold: { month: number; fy: number; all: number };
  series: { month: string; revenuePaise: number; licences: number; newOrgs: number }[];
  active: { paidOrgs: number; paidLicences: number; trialOrgs: number; mrrPaise: number; arrPaise: number };
  conversion: { orgs: number; paidEver: number; pct: number };
  renewals: { due7: { count: number; valuePaise: number }; due30: { count: number; valuePaise: number }; grace: number; expired: number; trialsEnding7: number };
  planMix: { plan: string; orgs: number; licences: number }[];
  topCustomers: { tenantId: string; name: string; revenuePaise: number }[];
  videoFull: number;
  pending: { count: number; totalPaise: number };
}
/** Licences to follow up now: ending this week, in grace days, or trials ending this week. */
export const followUps = (d: Dash) => d.renewals.due7.count + d.renewals.grace + d.renewals.trialsEnding7;
