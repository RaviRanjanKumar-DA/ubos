/** What the console knows about each organization in its lists (GET /platform/v1/tenants, /metrics and /plans). */
import type { Tone } from '@ubos/ui/kit';

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: string;
  industry: string | null;
  isInternal: boolean;
  plan: string;
  planCode: string;
  licences: number;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  endsAt: string | null;
  signedUpVia: string;
  users: number;
  workspaces: number;
  mrrPaise: number;
  setup?: { done: number; total: number };
}
export interface Metrics { mrrPaise: number; arrPaise: number; tenants: number; paying: number; trials: number; suspended: number; users: number }
export interface Plan { code: string; name: string; pricePerUserPaise: number; maxWorkspaces: number | null; isPublic: boolean }

export function orgStatus(t: Tenant): { label: string; tone: Tone } {
  if (t.status === 'suspended') return { label: 'Suspended', tone: 'bad' };
  if (t.status === 'expired') return { label: 'Paused (not renewed)', tone: 'bad' };
  if (t.status === 'grace') return { label: 'Grace days', tone: 'warn' };
  return t.subscriptionStatus === 'trialing' ? { label: 'Trial', tone: 'warn' } : { label: 'Active', tone: 'ok' };
}

export type OrgFilter = 'all' | 'active' | 'trial' | 'stopped';
export const ORG_FILTERS: [OrgFilter, string][] = [['all', 'All'], ['active', 'Active'], ['trial', 'On trial'], ['stopped', 'Grace, paused or suspended']];
export function orgMatches(t: Tenant, filter: OrgFilter, text: string) {
  const { label } = orgStatus(t);
  const kind: OrgFilter = label === 'Active' ? 'active' : label === 'Trial' ? 'trial' : 'stopped';
  const q = text.trim().toLowerCase();
  return (filter === 'all' || filter === kind) && (!q || [t.name, t.slug, t.industry].some((v) => v?.toLowerCase().includes(q)));
}
