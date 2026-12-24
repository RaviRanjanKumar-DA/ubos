/** The owner's Security page (GET /platform/v1/security). */
export const SECURITY_PATH = '/platform/v1/security';
type State = 'ok' | 'todo' | 'info';
export interface Check { key: string; state: State; title: string; detail: string }
export interface OrgSecurity {
  id: string; name: string; slug: string; status: string; users: number; with2fa: number; adminsWithout2fa: number; locked: number;
  phones: number; apiKeys: number; requires2fa: boolean; limitsNetworks: boolean; blocked: number;
}
export interface SecurityOverview {
  checks: Check[];
  week: { wrongSignIns: number; locked: number; blockedNetworks: number; copiedSignIns: number };
  organizations: OrgSecurity[];
  events: { id: string; at: string; what: string; where: string; ip: string | null }[];
}

export const CHECK_STATE = { ok: { label: 'Done', tone: 'ok' }, todo: { label: 'To do', tone: 'warn' }, info: { label: 'Note', tone: 'grey' } } as const;

/** "6 of 8 protections in place" (notes are not counted against the server). */
export function checkSummary(checks: Pick<Check, 'state'>[]): string {
  const counted = checks.filter((c) => c.state !== 'info');
  return `${counted.filter((c) => c.state === 'ok').length} of ${counted.length} protections in place`;
}

/** What an organization should fix, worst first. */
export function weakSpots(o: Pick<OrgSecurity, 'adminsWithout2fa' | 'locked' | 'blocked'>): string[] {
  const out: string[] = [];
  if (o.adminsWithout2fa) out.push(`${o.adminsWithout2fa} ${o.adminsWithout2fa === 1 ? 'admin' : 'admins'} without two-factor`);
  if (o.locked) out.push(`${o.locked} ${o.locked === 1 ? 'account is' : 'accounts are'} locked now`);
  if (o.blocked >= 20) out.push('Many blocked sign-ins this week');
  return out;
}
