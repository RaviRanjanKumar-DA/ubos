/** Team & roles (GET /platform/v1/staff, slice 8.36). */
export const STAFF_PATH = '/platform/v1/staff';
export interface Person {
  id: string; name: string; email: string; role: string; roleName: string; isActive: boolean; totpEnabled: boolean; twoFactorRequired: boolean;
  setup: 'password' | '2fa' | null; firstPasswordOver: boolean; locked: boolean; lastSeenAt: string | null; isMe: boolean; canChange: boolean;
}
export interface StaffRole { id: string; name: string; note: string; permissions: string[]; ready: boolean; people: number; canGive: boolean; canChange: boolean }
export interface Staff { people: Person[]; roles: StaffRole[] }
export interface Activity { id: string; at: string; who: string; action: string; about: string | null; ip: string | null }

export type Level = 'none' | 'view' | 'manage';
export const levelOf = (permissions: readonly string[], area: string): Level => (permissions.includes(`${area}.manage`) ? 'manage' : permissions.includes(`${area}.view`) ? 'view' : 'none');
/** The list with one area set to a level. */
export function withLevel(permissions: readonly string[], area: string, level: Level): string[] {
  const rest = permissions.filter((p) => !p.startsWith(`${area}.`));
  return level === 'none' ? rest : level === 'view' ? [...rest, `${area}.view`] : [...rest, `${area}.view`, `${area}.manage`];
}

/** One short word for where a person stands. */
export function personState(p: Pick<Person, 'isActive' | 'setup' | 'locked' | 'firstPasswordOver'>): { label: string; tone: 'ok' | 'warn' | 'bad' | 'grey' } {
  if (!p.isActive) return { label: 'Switched off', tone: 'grey' };
  if (p.firstPasswordOver) return { label: 'First password expired', tone: 'bad' };
  if (p.locked) return { label: 'Locked for a few minutes', tone: 'bad' };
  if (p.setup === 'password') return { label: 'Not signed in yet', tone: 'warn' };
  if (p.setup === '2fa') return { label: 'Two-factor to set up', tone: 'warn' };
  return { label: 'Active', tone: 'ok' };
}

const WORDS: Record<string, string> = {
  'platform.login': 'Signed in', 'platform.logout': 'Signed out', 'platform.login_failed': 'Wrong sign-in', 'platform.new_device': 'Signed in from a new device',
  'platform.staff_added': 'Added a person', 'platform.staff_changed': 'Changed a person', 'platform.staff_off': 'Switched a person off', 'platform.staff_on': 'Switched a person on',
  'platform.staff_reset': 'Gave a new first password', 'platform.staff_signed_out': 'Signed a person out', 'platform.password_check_failed': 'Wrong password while changing something', 'platform.2fa_enabled': 'Turned on two-factor', 'platform.2fa_disabled': 'Turned off two-factor',
  'platform.org_signed_out': 'Signed out an organization', 'tenant.suspended': 'Suspended an organization', 'tenant.reactivated': 'Reactivated an organization',
};
/** "platform.tenant_profile_updated" → "Tenant profile updated"; the common ones in plain words. */
export function actionText(action: string): string {
  if (Object.hasOwn(WORDS, action)) return WORDS[action];
  const t = action.replace(/^platform\./, '').replace(/[._]/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
