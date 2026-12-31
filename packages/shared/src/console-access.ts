/**
 * Who may do what in the Platform Console (the owner panel). Each area has "see" and, where something can be changed,
 * "change". People get a role; a role is a list of these. The server checks them on every request (PlatformGuard), the
 * console uses the same list to hide what a person cannot open.
 */
export interface ConsoleArea { key: string; label: string; group: string; note: string; manage?: string }

export const CONSOLE_AREAS = [
  { key: 'dashboard', group: 'Overview', label: 'Dashboard and revenue', note: 'Licence sales, monthly revenue and what is waiting' },
  { key: 'visitors', group: 'Overview', label: 'Website visitors', note: 'Visits to the public website' },
  { key: 'customers', group: 'Customers', label: 'Organizations', note: 'Company details, contact person, notes and business lines', manage: 'Edit details and business lines (adding a company also needs changing licences)' },
  { key: 'licences', group: 'Customers', label: 'Licences and modules', note: 'Plans, end dates, modules and calling of each customer', manage: 'Change plan, dates and modules, send reminders, suspend or reactivate' },
  { key: 'usage', group: 'Customers', label: 'Usage and space', note: 'Which features customers use and how much room they take', manage: 'Change video and file limits' },
  { key: 'leads', group: 'Sales and billing', label: 'Sales leads', note: 'People who signed up on the website, with phone and email', manage: 'Write follow-ups on a lead' },
  { key: 'billing', group: 'Sales and billing', label: 'Orders and invoices', note: 'Orders, payments and tax invoices', manage: 'Mark an order as paid' },
  { key: 'offers', group: 'Sales and billing', label: 'Offers', note: 'Discount codes and special prices', manage: 'Create and change offers' },
  { key: 'partners', group: 'Sales and billing', label: 'Setup partners', note: 'Partners, their services and registration orders', manage: 'Add partners, settle commission, refund or cancel' },
  { key: 'pricing', group: 'Product', label: 'Plans and prices', note: 'Packages, products on sale and module prices', manage: 'Change plans and prices' },
  { key: 'website', group: 'Product', label: 'Website', note: 'What the public website shows', manage: 'Show or hide features and industries, and change texts and questions' },
  { key: 'apps', group: 'Product', label: 'App marketplace', note: 'Apps waiting for a review', manage: 'Approve, send back or suspend an app' },
  { key: 'domains', group: 'Product', label: 'Customer domains', note: "Customers' own web addresses", manage: 'Check a domain or take it off' },
  { key: 'selfhost', group: 'Product', label: 'Self-hosted licences', note: 'Licences for customers on their own server', manage: 'Issue, open and revoke licences' },
  { key: 'security', group: 'System', label: 'Security', note: 'Protection, blocked sign-ins and weak spots', manage: 'Sign out everyone in an organization' },
  { key: 'settings', group: 'System', label: 'Settings', note: 'Company profile, bank, connections, legal pages, calling, notifications, signup and reminders', manage: 'Change these settings and the CRM that sign-ups go to' },
  { key: 'gateway', group: 'System', label: 'Online payment accounts', note: 'Which payment gateway is on (never the secret keys)', manage: 'Change payment keys: decides where customers’ money goes' },
  { key: 'keys', group: 'System', label: 'Encryption and connection keys', note: 'State of the server’s encryption key', manage: 'Re-encrypt saved secrets, and change the keys for email, Google, Microsoft, Meta and others' },
  { key: 'staff', group: 'System', label: 'Team and roles', note: 'Who works in this console and what they did', manage: 'Add people, give roles, reset sign-ins' },
] as const satisfies readonly ConsoleArea[];

export type ConsoleAreaKey = (typeof CONSOLE_AREAS)[number]['key'];
export type ConsolePermission = `${ConsoleAreaKey}.view` | `${ConsoleAreaKey}.manage`;

export const CONSOLE_PERMISSIONS: readonly ConsolePermission[] = CONSOLE_AREAS.flatMap((a): ConsolePermission[] => ('manage' in a ? [`${a.key}.view`, `${a.key}.manage`] : [`${a.key}.view`]));
const KNOWN = new Set<string>(CONSOLE_PERMISSIONS);
export const isConsolePermission = (p: string): p is ConsolePermission => KNOWN.has(p);

/** Known permissions only, each once, in list order; being allowed to change something always includes seeing it. */
export function cleanConsolePermissions(list: readonly string[]): ConsolePermission[] {
  const want = new Set(list.flatMap((p) => (p.endsWith('.manage') ? [p, p.replace(/\.manage$/, '.view')] : [p])));
  return CONSOLE_PERMISSIONS.filter((p) => want.has(p));
}

export interface ConsoleRole { key: string; name: string; note: string; permissions: readonly ConsolePermission[] }
const see = (...keys: ConsoleAreaKey[]) => keys.map((k): ConsolePermission => `${k}.view`);
const change = (...keys: ConsoleAreaKey[]) => keys.flatMap((k): ConsolePermission[] => [`${k}.view`, `${k}.manage`]);

/** Ready-made roles. "owner" and "admin" open everything; only an owner can touch an owner. */
export const CONSOLE_ROLES: readonly ConsoleRole[] = [
  { key: 'owner', name: 'Owner', note: 'Everything, and the only one who can add or change another owner', permissions: CONSOLE_PERMISSIONS },
  { key: 'admin', name: 'Administrator', note: 'Everything except changing an owner', permissions: CONSOLE_PERMISSIONS },
  { key: 'sales', name: 'Sales', note: 'Works the website sign-ups, sees customers, licences and prices', permissions: cleanConsolePermissions([...see('visitors', 'customers', 'licences', 'offers', 'partners', 'pricing'), ...change('leads')]) },
  { key: 'support', name: 'Support', note: 'Helps customers: details, business lines, domains and registrations', permissions: cleanConsolePermissions([...see('licences', 'usage'), ...change('customers', 'partners', 'domains')]) },
  { key: 'finance', name: 'Accounts', note: 'Orders, invoices, renewals, offers and partner settlements', permissions: cleanConsolePermissions([...see('dashboard', 'customers', 'pricing'), ...change('licences', 'billing', 'offers', 'partners')]) },
  { key: 'tech', name: 'Technical', note: 'Space, domains, website features, apps; sees security and settings', permissions: cleanConsolePermissions([...see('selfhost', 'security', 'settings'), ...change('usage', 'domains', 'website', 'apps')]) },
];
/** PlatformUser.role for a person with a role made by the owner (PlatformUser.roleId points at it). */
export const OWN_CONSOLE_ROLE = 'custom';
const FULL = ['owner', 'admin'];

export interface ConsolePerson { role: string; ownRole?: { name: string; permissions: readonly string[] } | null }

/** What one person may do. An unknown role may do nothing. */
export function consoleAccess(p: ConsolePerson): ConsolePermission[] {
  if (FULL.includes(p.role)) return [...CONSOLE_PERMISSIONS];
  if (p.role === OWN_CONSOLE_ROLE) return cleanConsolePermissions(p.ownRole?.permissions ?? []);
  return [...(CONSOLE_ROLES.find((r) => r.key === p.role)?.permissions ?? [])];
}
export const consoleRoleName = (p: ConsolePerson): string => (p.role === OWN_CONSOLE_ROLE ? p.ownRole?.name : CONSOLE_ROLES.find((r) => r.key === p.role)?.name) ?? 'No role';

/** Does this list allow it? Several needs = any one of them is enough. */
export const consoleAllows = (have: readonly string[], need: ConsolePermission | readonly ConsolePermission[]): boolean => (typeof need === 'string' ? [need] : need).some((n) => have.includes(n));

/**
 * May `actor` give or take this access? Nobody hands out more than they have themselves, and owners are only for owners.
 * This one rule covers adding a person, changing a role and resetting someone's sign-in.
 */
export function mayHandle(actor: ConsolePerson, target: ConsolePerson): boolean {
  if (actor.role === 'owner') return true;
  if (target.role === 'owner') return false;
  const mine = consoleAccess(actor);
  return consoleAccess(target).every((p) => mine.includes(p));
}

/** "Sees 6 areas, can change 3" for a role card. */
export function accessSummary(permissions: readonly string[]): string {
  const list = cleanConsolePermissions(permissions);
  if (list.length === CONSOLE_PERMISSIONS.length) return 'Everything';
  const views = list.filter((p) => p.endsWith('.view')).length, edits = list.length - views;
  if (!views) return 'Nothing yet';
  return `Sees ${views} ${views === 1 ? 'area' : 'areas'}, ${edits ? `can change ${edits}` : 'changes nothing'}`;
}
