/**
 * Where things are in the Platform Console: the side menu, each page's tabs, and the address of every page.
 * Pages live after the # (…/console#/settings/payment), so refresh, back, bookmarks and links work the same on the
 * console's own address and inside the website, without a server route per page.
 */
import type { ConsolePermission } from '@ubos/shared';

export type PageId =
  | 'dashboard' | 'visitors' | 'leads' | 'orders' | 'invoices' | 'offers' | 'partners' | 'organizations' | 'licences'
  | 'usage' | 'pricing' | 'apps' | 'domains' | 'selfhost' | 'features' | 'security' | 'team' | 'settings' | 'profile';
export type Tab = readonly [key: string, label: string];
export interface Page { label: string; icon: string; title: string; note: string; tabs?: readonly Tab[] }

export const PAGES: Record<PageId, Page> = {
  dashboard: { label: 'Dashboard', icon: 'dashboard', title: 'Dashboard', note: 'What needs you today, licence sales and customers.' },
  visitors: { label: 'Website visitors', icon: 'trend', title: 'Website visitors', note: 'Who visits your website, where they come from and how many become customers.' },
  leads: {
    label: 'Sales leads', icon: 'funnel', title: 'Sales leads', note: 'Everyone who started a sign-up on your website. Call the unpaid ones and note what they said.',
    tabs: [['people', 'Sign-ups'], ['crm', 'Send to your CRM']],
  },
  orders: { label: 'Orders & payments', icon: 'finance', title: 'Orders & payments', note: 'Licence and service orders from every organization. Confirm a payment to apply it.' },
  invoices: { label: 'Invoices', icon: 'receipt', title: 'Invoices', note: 'Tax invoices UBOS issued to customers.' },
  offers: { label: 'Offers', icon: 'tag', title: 'Offers & special prices', note: 'Discount codes for the website and Billing, and special prices for one customer.' },
  partners: {
    label: 'Setup partners', icon: 'checklist', title: 'Setup partners', note: 'CAs and registration companies who do customers’ registrations. You earn a service charge, and commission from companies.',
    tabs: [['orders', 'Orders'], ['partners', 'Partners'], ['offers', 'Services and prices']],
  },
  organizations: { label: 'Organizations', icon: 'tenants', title: 'Organizations', note: 'Every company using UBOS, including your own. Open one to manage it.' },
  licences: { label: 'Licences & renewals', icon: 'calendar', title: 'Licences & renewals', note: 'Every customer licence with its end date. Follow up on renewals before they lapse.' },
  usage: { label: 'Usage & space', icon: 'trend', title: 'Usage & space', note: 'What every organization does with UBOS, from leads and bills to courses and websites, and how much room their videos and files take.', tabs: [['features', 'What they use'], ['space', 'Space and limits']] },
  pricing: {
    label: 'Plans & prices', icon: 'list', title: 'Plans & prices', note: 'Create packages, change prices and choose what organizations can buy.',
    tabs: [['plans', 'Plans'], ['products', 'Products on sale'], ['modules', 'Module prices']],
  },
  apps: { label: 'App marketplace', icon: 'board', title: 'App marketplace', note: 'Apps that partners and customers want to list for everyone. Check what they ask for before approving.' },
  features: {
    label: 'Website', icon: 'megaphone', title: 'Website', note: 'What your public website shows and says. New features appear by themselves; switch off or reword any you like.',
    tabs: [['features', 'Features'], ['home', 'Home page'], ['questions', 'Questions'], ['industries', 'Industries']],
  },
  domains: { label: 'Customer domains', icon: 'integrations', title: 'Customer domains', note: "Customers' own domains for their websites and landing pages. Add them to the server when they are ready." },
  selfhost: { label: 'Self-hosted', icon: 'integrations', title: 'Self-hosted', note: "Licences for customers who run UBOS on their own server, and this server's own licence and version." },
  security: {
    label: 'Security', icon: 'lock', title: 'Security', note: 'How UBOS is protected, what was blocked, and which organizations need a look.',
    tabs: [['server', 'Protection'], ['organizations', 'Organizations'], ['events', 'What happened']],
  },
  team: {
    label: 'Team & roles', icon: 'hr', title: 'Team & roles', note: 'Who works in this console, what each role may see and change, and what everyone did.',
    tabs: [['people', 'People'], ['roles', 'Roles'], ['activity', 'Who did what']],
  },
  settings: {
    label: 'Settings', icon: 'settings', title: 'Settings', note: 'Each part of your setup has its own tab and its own Save button.',
    tabs: [['company', 'Company profile'], ['invoicing', 'Invoices & bank'], ['payment', 'Online payment'], ['connections', 'Connections'], ['legal', 'Legal pages'], ['calling', 'UBOS Calling'], ['push', 'Phone notifications'], ['signup', 'Signup & trials'], ['reminders', 'Reminders'], ['encryption', 'Encryption key']],
  },
  profile: {
    label: 'My profile', icon: 'hr', title: 'My profile', note: 'Your own sign-in to this console.',
    tabs: [['account', 'Account'], ['security', 'Password & 2FA'], ['devices', 'Devices']],
  },
};

/** The side menu, one group per kind of work. My profile opens from the name button instead. */
export const GROUPS: { title: string; pages: PageId[] }[] = [
  { title: 'Overview', pages: ['dashboard', 'visitors'] },
  { title: 'Customers', pages: ['organizations', 'licences', 'usage'] },
  { title: 'Sales & billing', pages: ['leads', 'orders', 'invoices', 'offers', 'partners'] },
  { title: 'Product', pages: ['pricing', 'features', 'apps', 'domains', 'selfhost'] },
  { title: 'System', pages: ['team', 'security', 'settings'] },
];

/** Tabs of one organization's page (#/organizations/<id>/<tab>). */
export const CUSTOMER_TABS: readonly Tab[] = [
  ['overview', 'Overview'], ['details', 'Company & contact'], ['modules', 'Modules'], ['usage', 'Usage & space'], ['calling', 'Calling'], ['lines', 'Business lines'], ['billing', 'Orders & invoices'],
];

type Need = ConsolePermission | readonly ConsolePermission[];
/** What opens each page (packages/shared/src/console-access.ts). My profile is everyone's own. */
const PAGE_NEED: Record<Exclude<PageId, 'profile' | 'settings'>, Need> = {
  dashboard: 'dashboard.view', visitors: 'visitors.view', leads: 'leads.view', orders: 'billing.view', invoices: 'billing.view', offers: 'offers.view', partners: 'partners.view',
  organizations: 'customers.view', licences: 'licences.view', usage: 'usage.view', pricing: 'pricing.view', apps: 'apps.view', domains: 'domains.view', selfhost: 'selfhost.view',
  features: 'website.view', security: 'security.view', team: 'staff.view',
};
const SETTINGS_TAB_NEED: Record<string, Need> = { payment: 'gateway.view', encryption: 'keys.view' };
const CUSTOMER_TAB_NEED: Record<string, Need> = { modules: 'licences.view', calling: 'licences.view', usage: 'usage.view', billing: 'billing.view' };

const has = (have: readonly string[], need: Need) => (typeof need === 'string' ? [need] : need).some((n) => have.includes(n));
/** The tabs of a page (or of one organization) this person may open. */
export const openTabs = (page: PageId, have: readonly string[]): readonly Tab[] =>
  (PAGES[page].tabs ?? []).filter(([k]) => page !== 'settings' || has(have, SETTINGS_TAB_NEED[k] ?? 'settings.view'));
export const openCustomerTabs = (have: readonly string[]): readonly Tab[] => CUSTOMER_TABS.filter(([k]) => has(have, CUSTOMER_TAB_NEED[k] ?? 'customers.view'));
export const canOpen = (page: PageId, have: readonly string[]): boolean => page === 'profile' || (page === 'settings' ? openTabs(page, have).length > 0 : has(have, PAGE_NEED[page]));
/** The side menu for this person: only pages that open, no empty groups. */
export const openGroups = (have: readonly string[]) => GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => canOpen(p, have)) })).filter((g) => g.pages.length);

/** Where an address leads this person: a tab they may open, their first page instead of a closed Dashboard, or null when the page is closed. */
export function allowedRoute(route: Route, have: readonly string[]): Route | null {
  if (!canOpen(route.page, have)) {
    const first = openGroups(have)[0]?.pages[0];
    return route.page === 'dashboard' && first ? allowedRoute({ page: first, id: null, tab: known(PAGES[first].tabs, undefined) }, have) : null;
  }
  if (route.tab === null) return route;
  const tabs = route.id ? openCustomerTabs(have) : openTabs(route.page, have);
  return { ...route, tab: known(tabs, route.tab) };
}

export interface Route { page: PageId; id: string | null; tab: string | null }

const known = (tabs: readonly Tab[] | undefined, tab: string | undefined) => (tabs ? (tabs.find(([k]) => k === tab) ?? tabs[0])[0] : null);
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return ''; } };

/** "#/settings/payment" → that page and tab; anything unknown falls back to the Dashboard or the page's first tab. */
export function parseRoute(hash: string): Route {
  const [page, a, b] = hash.replace(/^#?\/?/, '').split('/').map(decode);
  if (!Object.hasOwn(PAGES, page)) return { page: 'dashboard', id: null, tab: null };
  const p = page as PageId;
  if (p === 'organizations') return a ? { page: p, id: a, tab: known(CUSTOMER_TABS, b) } : { page: p, id: null, tab: null };
  return { page: p, id: null, tab: known(PAGES[p].tabs, a) };
}

export const pageHref = (page: PageId, tab?: string) => `#/${page}${tab ? `/${tab}` : ''}`;
export const customerHref = (id: string, tab?: string) => `#/organizations/${encodeURIComponent(id)}${tab ? `/${tab}` : ''}`;

export interface JumpHit { href: string; label: string; icon: string; group: string; note?: string }
/** Quick search (Ctrl+K): organizations first, then pages and their tabs. Every word typed must match. */
export function jumpHits(text: string, orgs: { id: string; name: string; slug: string }[], have: readonly string[] | null = null, max = 8): JumpHit[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const pages = (Object.keys(PAGES) as PageId[]).filter((k) => !have || canOpen(k, have)).flatMap((k): JumpHit[] => {
    const p = PAGES[k];
    return [
      { href: pageHref(k), label: p.label, icon: p.icon, group: 'Pages' },
      ...(words.length ? ((have ? openTabs(k, have) : p.tabs) ?? []).map(([t, l]) => ({ href: pageHref(k, t), label: l, icon: p.icon, group: 'Pages', note: p.label })) : []),
    ];
  }).filter((h) => match(`${h.label} ${h.note ?? ''}`));
  const found = words.length ? orgs.filter((o) => match(`${o.name} ${o.slug}`)).map((o) => ({ href: customerHref(o.id), label: o.name, icon: 'tenants', group: 'Organizations', note: o.slug })) : [];
  return [...found.slice(0, max), ...pages.slice(0, words.length ? max : pages.length)];
}
