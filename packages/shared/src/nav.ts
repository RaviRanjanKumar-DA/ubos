import { LICENCE_MODULES } from './licence-modules';
import { PERMISSION_FEATURE, type PermissionKey } from './permissions';

/**
 * The app's menu, in one place: the website's side menu and the phone app's Menu tab (GET /mobile/v1/menu) both read
 * it, so a page added here shows up in both. Modules hold sections, sections hold pages: put a new page in the
 * section it belongs to.
 */
export type NavLink = { href: string; label: string; icon: string; perm: string; feature?: string; section?: string };
export type NavSoon = { label: string; icon: string; phase: number; section?: string };
// One module of the menu. `feature`: the licence module it belongs to. When the organization's licence does not include
// it, the whole module is hidden (the API refuses it too). An item's own `feature` replaces the module's.
export type NavGroup = { id: string; title?: string; icon?: string; feature?: string; items: (NavLink | NavSoon)[] };

/** One section of a module: its pages under a small heading of their own. */
const section = (title: string, items: NavLink[]): NavLink[] => items.map((i) => ({ ...i, section: title }));

// One module per licence module (Platform Console → customer → Modules), in the order people work.
export const NAV: NavGroup[] = [
  { id: 'work', items: [
    { href: '/app/dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
    { href: '/app/calendar', label: 'Calendar & Tasks', icon: 'calendar', perm: 'crm.lead.view', feature: 'module.crm' },
    { href: '/app/chat', label: 'Team chat', icon: 'forum', perm: '' },
    { href: '/app/files', label: 'Files', icon: 'folder', perm: '', feature: 'svc.files' },
    { href: '/app/training', label: 'Training', icon: 'flag', perm: '', feature: 'svc.training' },
  ] },
  { id: 'reports', title: 'Reports & Goals', icon: 'trend', items: [
    { href: '/app/reports', label: 'Reports', icon: 'trend', perm: 'dashboard.view' },
    { href: '/app/forecast', label: 'Forecast', icon: 'flag', perm: 'crm.lead.view', feature: 'module.crm' },
    { href: '/app/journeys', label: 'Journeys', icon: 'trend', perm: 'dashboard.view' },
    { href: '/app/goals', label: 'Goals', icon: 'flag', perm: 'dashboard.view' },
  ] },
  { id: 'business', title: 'My business', icon: 'flag', items: [
    { href: '/app/business-setup', label: 'Start a business', icon: 'flag', perm: 'business.view' },
    { href: '/app/brand-kit', label: 'Brand kit', icon: 'star', perm: 'business.view' },
  ] },
  { id: 'sales', title: 'Leads & Sales', icon: 'funnel', feature: 'module.crm', items: [
    ...section('Leads', [
      { href: '/app/leads', label: 'Leads', icon: 'funnel', perm: 'crm.lead.view' },
      { href: '/app/lists', label: 'Lead lists', icon: 'list', perm: 'crm.lead.view' },
      { href: '/app/grid', label: 'Spreadsheet view', icon: 'board', perm: 'crm.lead.view' },
      { href: '/app/bulk', label: 'Bulk tools', icon: 'upload', perm: 'crm.lead.view' },
      { href: '/app/lead-rules', label: 'Lead rules', icon: 'funnel', perm: 'crm.routing.manage' },
      { href: '/app/forms', label: 'Salesform', icon: 'form', perm: 'crm.lead.view' },
    ]),
    ...section('Customers', [
      { href: '/app/customers', label: 'Customers', icon: 'hr', perm: 'crm.customer.view' },
      { href: '/app/booking', label: 'Booking links', icon: 'clock', perm: 'crm.booking.manage' },
      { href: '/app/access', label: 'Access & renewals', icon: 'unlock', perm: 'crm.access.view' },
      { href: '/app/portal', label: 'Customer portal', icon: 'share', perm: 'portal.manage' },
      { href: '/app/own-app', label: 'Your own app', icon: 'phone', perm: 'portal.manage', feature: 'svc.ownapp' },
    ]),
    ...section('Products & orders', [
      { href: '/app/products', label: 'Products & prices', icon: 'tag', perm: 'crm.lead.view' },
      { href: '/app/gallery', label: 'Gallery', icon: 'share', perm: 'crm.lead.view' },
      { href: '/app/contracts', label: 'Contracts', icon: 'form', perm: 'crm.lead.view' },
      { href: '/app/store', label: 'Online store', icon: 'share', perm: 'crm.order.view', feature: 'svc.store' },
      { href: '/app/orders', label: 'Sales orders', icon: 'receipt', perm: 'crm.order.view' },
      { href: '/app/shipments', label: 'Courier', icon: 'pin', perm: 'crm.order.view', feature: 'svc.courier' },
    ]),
    ...section('Processes & approvals', [
      { href: '/app/processes', label: 'Processes', icon: 'tree', perm: 'crm.lead.view' },
      { href: '/app/approvals', label: 'Approvals', icon: 'check', perm: 'crm.lead.view' },
    ]),
    ...section('Incentives', [
      { href: '/app/my-incentives', label: 'My incentives', icon: 'star', perm: 'incentive.view' },
      { href: '/app/incentives', label: 'Sales incentives', icon: 'trend', perm: 'incentive.manage' },
    ]),
  ] },
  { id: 'comm', title: 'Follow-ups & Calling', icon: 'calls', feature: 'module.followups', items: [
    ...section('Calling', [
      { href: '/app/calls', label: 'Calls', icon: 'calls', perm: 'crm.lead.view' },
      { href: '/app/ivr', label: 'IVR & routing', icon: 'tree', perm: 'crm.routing.manage', feature: 'module.telephony' },
      { href: '/app/campaigns', label: 'Bulk calling', icon: 'checklist', perm: 'crm.lead.update', feature: 'svc.bulkcalls' },
      { href: '/app/ai-calling', label: 'AI calling', icon: 'ai', perm: 'crm.campaign.manage', feature: 'svc.ai_calls' },
    ]),
    ...section('Messages', [
      { href: '/app/bulk-messages', label: 'Bulk messages', icon: 'megaphone', perm: 'crm.message.manage', feature: 'svc.bulk_messages' },
      { href: '/app/outreach', label: 'SMS & Email', icon: 'mail', perm: 'crm.message.send' },
      { href: '/app/inbox', label: 'Inbox', icon: 'forum', perm: 'crm.whatsapp.chat', feature: 'module.whatsapp' },
      { href: '/app/whatsapp', label: 'WhatsApp CRM', icon: 'trend', perm: 'crm.whatsapp.broadcast', feature: 'svc.whatsapp_crm' },
      { href: '/app/whatsapp-shop', label: 'WhatsApp shop', icon: 'share', perm: 'crm.whatsapp.chat', feature: 'svc.whatsapp_shop' },
      { href: '/app/chatbot', label: 'Chatbot & web chat', icon: 'ai', perm: 'crm.chatbot.manage', feature: 'module.whatsapp' },
    ]),
  ] },
  { id: 'marketing', title: 'Marketing', icon: 'megaphone', feature: 'module.marketing', items: [
    ...section('Campaigns & pages', [
      { href: '/app/email-campaigns', label: 'Email campaigns', icon: 'megaphone', perm: 'marketing.manage' },
      { href: '/app/reviews', label: 'Google reviews', icon: 'star', perm: 'marketing.manage', feature: 'svc.reviews' },
      { href: '/app/social', label: 'Social media posts', icon: 'calendar', perm: 'marketing.manage', feature: 'svc.social' },
      { href: '/app/website', label: 'Website', icon: 'dashboard', perm: 'marketing.manage', feature: 'svc.website' },
      { href: '/app/landing-pages', label: 'Landing pages', icon: 'form', perm: 'marketing.manage' },
    ]),
    ...section('Results', [
      { href: '/app/tracking', label: 'Website visitors', icon: 'trend', perm: 'marketing.manage' },
      { href: '/app/roi', label: 'Source ROI', icon: 'finance', perm: 'marketing.manage' },
    ]),
  ] },
  { id: 'support', title: 'Help desk', icon: 'chat', feature: 'module.support', items: [
    ...section('Customer queries', [
      { href: '/app/tickets', label: 'Tickets', icon: 'chat', perm: 'support.ticket.view' },
      { href: '/app/support-calls', label: 'Support calls', icon: 'calls', perm: 'support.ticket.view', feature: 'module.followups' },
    ]),
    ...section('Answers & feedback', [
      { href: '/app/knowledge', label: 'Knowledge base', icon: 'form', perm: 'support.ticket.view' },
      { href: '/app/surveys', label: 'Surveys & ratings', icon: 'star', perm: 'support.ticket.view', feature: 'svc.surveys' },
    ]),
  ] },
  { id: 'finance', title: 'Accounts & Finance', icon: 'finance', feature: 'module.finance', items: [
    ...section('Billing & payments', [
      { href: '/app/invoices', label: 'Invoices', icon: 'receipt', perm: 'finance.invoice.view' },
      { href: '/app/pos', label: 'Shop counter (POS)', icon: 'receipt', perm: 'pos.sell', feature: 'svc.pos' },
      { href: '/app/tax-docs', label: 'E-invoices & e-way bills', icon: 'receipt', perm: 'taxdoc.manage', feature: 'svc.einvoice' },
      { href: '/app/checkout', label: 'Checkout & coupons', icon: 'tag', perm: 'finance.invoice.view', feature: 'svc.checkout' },
      { href: '/app/collections', label: 'Collections', icon: 'finance', perm: 'finance.invoice.view' },
    ]),
    ...section('Repeat customers', [
      { href: '/app/memberships', label: 'Memberships', icon: 'star', perm: 'finance.invoice.view', feature: 'svc.memberships' },
      { href: '/app/loyalty', label: 'Loyalty points', icon: 'star', perm: 'finance.invoice.view', feature: 'svc.loyalty' },
    ]),
    ...section('Expenses & books', [
      { href: '/app/expenses', label: 'Expenses', icon: 'list', perm: 'finance.expense.manage' },
      { href: '/app/purchases', label: 'Purchases & suppliers', icon: 'tag', perm: 'purchase.view', feature: 'svc.purchases' },
      { href: '/app/pnl', label: 'Profit & loss', icon: 'trend', perm: 'finance.pnl.view' },
      { href: '/app/books', label: 'Books & balance sheet', icon: 'receipt', perm: 'books.view', feature: 'svc.books' },
      { href: '/app/accounting', label: 'Accounting sync', icon: 'refresh', perm: 'finance.accounting' },
      { href: '/app/gst-returns', label: 'GST returns', icon: 'checklist', perm: 'gst.view', feature: 'svc.gst' },
    ]),
    ...section('Stock', [
      { href: '/app/inventory', label: 'Inventory', icon: 'integrations', perm: 'inventory.view', feature: 'module.inventory' },
    ]),
  ] },
  { id: 'people', title: 'HR & Payroll', icon: 'hr', feature: 'module.hrms', items: [
    ...section('My HR', [
      { href: '/app/me/attendance', label: 'My attendance', icon: 'clock', perm: '', feature: 'svc.hr_attendance' },
      { href: '/app/my-payslips', label: 'My payslips', icon: 'receipt', perm: '', feature: 'svc.hr_payroll' },
    ]),
    ...section('Team', [
      { href: '/app/hr', label: 'Employees', icon: 'hr', perm: 'hr.employee.view' },
      { href: '/app/hr/attendance', label: 'Attendance', icon: 'calendar', perm: 'hr.attendance.view' },
      { href: '/app/hr/leave', label: 'Leave', icon: 'checklist', perm: 'hr.leave.approve' },
      { href: '/app/hr/assets', label: 'Assets', icon: 'tag', perm: 'hr.asset.manage' },
    ]),
    ...section('Hiring', [
      { href: '/app/recruitment', label: 'Hiring', icon: 'leads', perm: 'hr.recruit.manage', feature: 'svc.recruitment' },
      { href: '/app/recruitment/interviews', label: 'My interviews', icon: 'chat', perm: '', feature: 'svc.recruitment' },
    ]),
    ...section('Salaries', [
      { href: '/app/payroll', label: 'Payroll', icon: 'finance', perm: 'payroll.view' },
    ]),
  ] },
  { id: 'projects', title: 'Projects', icon: 'checklist', feature: 'module.projects', items: [
    { href: '/app/projects', label: 'Projects', icon: 'checklist', perm: 'project.view' },
    { href: '/app/timesheet', label: 'Timesheet', icon: 'calendar', perm: 'project.time.log' },
  ] },
  { id: 'field', title: 'Field sales', icon: 'pin', feature: 'module.field', items: [
    { href: '/app/field', label: 'Field visits', icon: 'pin', perm: 'field.work' },
  ] },
  { id: 'events', title: 'Events & courses', icon: 'calendar', feature: 'module.events', items: [
    ...section('Events', [
      { href: '/app/events', label: 'Events & workshops', icon: 'calendar', perm: 'events.checkin' },
    ]),
    ...section('Classes', [
      { href: '/app/courses', label: 'Courses', icon: 'list', perm: 'events.manage', feature: 'svc.courses' },
      { href: '/app/videos', label: 'Class videos', icon: 'play', perm: 'events.manage', feature: 'svc.class_videos' },
      { href: '/app/batches', label: 'Batches & attendance', icon: 'checklist', perm: 'events.checkin', feature: 'svc.batches' },
    ]),
    ...section('Tests & certificates', [
      { href: '/app/tests', label: 'Tests & assignments', icon: 'check', perm: 'events.manage', feature: 'svc.tests' },
      { href: '/app/certificates', label: 'Certificates', icon: 'star', perm: 'events.manage', feature: 'svc.certificates' },
    ]),
    ...section('Together', [
      { href: '/app/community', label: 'Community', icon: 'forum', perm: 'community.manage', feature: 'svc.community' },
    ]),
  ] },
  { id: 'partners', title: 'Partners & dealers', icon: 'share', feature: 'module.partners', items: [
    { href: '/app/partners', label: 'Partners & dealers', icon: 'share', perm: 'partner.view' },
  ] },
  { id: 'automations', title: 'Automation & Apps', icon: 'bolt', items: [
    ...section('Automation', [
      { href: '/app/automation/flows', label: 'Workflows', icon: 'tree', perm: 'crm.automation.manage', feature: 'module.workflows' },
      { href: '/app/automation', label: 'Rules & sequences', icon: 'bolt', perm: 'crm.automation.manage', feature: 'module.workflows' },
      { href: '/app/automation/schedules', label: 'Schedules', icon: 'calendar', perm: 'dashboard.view' },
    ]),
    ...section('Connected apps', [
      { href: '/app/marketplace', label: 'App marketplace', icon: 'board', perm: 'org.apps.manage' },
      { href: '/app/integrations', label: 'Apps', icon: 'integrations', perm: 'integrations.view', feature: 'module.integrations' },
      { href: '/app/chat-apps', label: 'Slack & Teams', icon: 'chat', perm: 'integrations.manage', feature: 'module.integrations' },
      { href: '/app/connected', label: 'Connected accounts', icon: 'share', perm: 'crm.message.send' },
      { href: '/app/ai-connections', label: 'AI assistants', icon: 'share', perm: 'crm.lead.view' },
      { href: '/app/extension', label: 'Browser extension', icon: 'integrations', perm: 'crm.lead.view' },
    ]),
    ...section('For developers', [
      { href: '/app/automation/api-templates', label: 'API templates', icon: 'code', perm: 'crm.automation.manage', feature: 'module.workflows' },
      { href: '/app/developer', label: 'Webhooks & API', icon: 'share', perm: 'integrations.developer', feature: 'module.integrations' },
    ]),
  ] },
  { id: 'ai', title: 'AI', icon: 'ai', feature: 'module.ai', items: [
    { href: '/app/ai', label: 'AI assistant', icon: 'star', perm: 'ai.manage' },
    { href: '/app/ai-agents', label: 'AI agents', icon: 'star', perm: 'ai.agent.use' },
  ] },
  { id: 'org', title: 'Settings', icon: 'settings', items: [
    ...section('Set up', [
      { href: '/app/setup', label: 'Setup Guide', icon: 'checklist', perm: 'org.workspace.manage' },
      { href: '/app/workspaces', label: 'Business lines', icon: 'workspaces', perm: 'org.workspace.view' },
      { href: '/app/custom-objects', label: 'Custom modules', icon: 'board', perm: 'custom.object.manage' },
      { href: '/app/sandbox', label: 'Sandbox', icon: 'board', perm: 'org.sandbox.manage' },
    ]),
    ...section('People & access', [
      { href: '/app/users', label: 'Users', icon: 'leads', perm: 'org.user.view' },
      { href: '/app/roles', label: 'Roles & Permissions', icon: 'audit', perm: 'org.user.view' },
      { href: '/app/org', label: 'Org Structure', icon: 'tenants', perm: 'org.user.view' },
    ]),
    ...section('Security & privacy', [
      { href: '/app/settings/security', label: 'Security Policy', icon: 'lock', perm: 'org.security.manage' },
      { href: '/app/security-centre', label: 'Security centre', icon: 'lock', perm: 'org.security.manage' },
      { href: '/app/privacy', label: 'Privacy & data requests', icon: 'lock', perm: 'privacy.manage' },
      { href: '/app/audit', label: 'Audit Log', icon: 'history', perm: 'audit.view' },
      { href: '/app/compliance', label: 'Compliance (ISO 27001)', icon: 'checklist', perm: 'compliance.view' },
    ]),
    ...section('Plan & licences', [
      { href: '/app/billing', label: 'Billing & Licences', icon: 'receipt', perm: 'org.billing.manage' },
    ]),
  ] },
];
export const isNavLink = (i: NavLink | NavSoon): i is NavLink => 'href' in i;

/** The menu one person sees: pages their licence and role open, without empty groups. */
export function navFor(nav: NavGroup[], features: Iterable<string>, can: (perm: string) => boolean): NavGroup[] {
  const on = new Set(features);
  const open = (i: NavLink, g: NavGroup) => { const f = i.feature ?? g.feature; return (!f || on.has(f)) && (!i.perm || can(i.perm)); };
  return nav.map((g) => ({ ...g, items: g.items.filter((i) => !isNavLink(i) || open(i, g)) })).filter((g) => g.items.length);
}

/** A module's pages in their sections, in menu order. Pages without a section come as one part without a title. */
export function navSections<T extends { section?: string }>(items: T[]): { title?: string; items: T[] }[] {
  const out: { title?: string; items: T[] }[] = [];
  for (const i of items) {
    const part = out.find((p) => p.title === i.section);
    if (part) part.items.push(i); else out.push({ title: i.section, items: [i] });
  }
  return out;
}

const PAGES = NAV.flatMap((g) => g.items.filter(isNavLink).map((i) => i.href)).sort((a, b) => b.length - a.length);

/** The menu page a link belongs to (`/app/leads/<id>` → `/app/leads`), or null for pages outside the menu. */
export function navPageOf(link: string): string | null {
  const path = link.split(/[?#]/)[0].replace(/\/+$/, '');
  return PAGES.find((h) => path === h || path.startsWith(`${h}/`)) ?? null;
}

/** Every page of the menu that this person cannot open: the phone app leaves out notifications about them. */
export function navClosed(features: Iterable<string>, can: (perm: string) => boolean): string[] {
  const open = new Set(navFor(NAV, features, can).flatMap((g) => g.items.filter(isNavLink).map((i) => i.href)));
  return PAGES.filter((h) => !open.has(h));
}

/**
 * For the owner (Platform Console → customer → Modules): the pages one licence module puts in a company's menu when the
 * company has these features. People still see only what their role opens.
 */
export function modulePages(moduleKey: string, features: Iterable<string>): NavLink[] {
  const m = LICENCE_MODULES.find((x) => x.key === moduleKey);
  if (!m) return [];
  const on = new Set(features), own = new Set<string>([...m.features, ...(m.services ?? []).map((x) => x.key)]);
  const licensed = (perm: string) => { const f = PERMISSION_FEATURE[perm as PermissionKey]; return !f || on.has(f); };
  return navFor(NAV, on, licensed).flatMap((g) => g.items.filter(isNavLink).filter((i) => own.has(g.feature ?? i.feature ?? '')));
}

// ── A shorter menu per business line (8.10). Only the menu: rights and links stay as they are. ──
/** Pages that fit some businesses and not others. Everything else always stays in the menu. */
export const BUSINESS_PAGES = [
  '/app/journeys', '/app/grid', '/app/gallery', '/app/booking', '/app/contracts', '/app/access', '/app/store', '/app/orders', '/app/shipments', '/app/incentives', '/app/my-incentives',
  '/app/ivr', '/app/campaigns', '/app/ai-calling', '/app/pos', '/app/inventory', '/app/projects', '/app/timesheet', '/app/field', '/app/events', '/app/videos', '/app/courses', '/app/tests', '/app/batches', '/app/certificates', '/app/partners',
  '/app/automation/api-templates', '/app/developer', '/app/extension', '/app/ai-connections',
];
/** Pages that can never be put away: without them a person could not find the way back. */
export const MENU_ALWAYS = ['/app/dashboard', '/app/leads', '/app/setup', '/app/workspaces', '/app/billing', '/app/users', '/app/roles'];
/** Keeps only real menu pages that may be put away. */
export const cleanHidden = (hrefs: string[]) => [...new Set(hrefs)].filter((h) => PAGES.includes(h) && !MENU_ALWAYS.includes(h));
/** With "All business lines" open, a page is put away only when every line puts it away. */
export function hiddenFor(lines: { id: string; menuHidden?: string[] }[], current: string | null): string[] {
  const now = current ? lines.filter((l) => l.id === current) : lines;
  return now.length ? (now[0].menuHidden ?? []).filter((h) => now.every((l) => l.menuHidden?.includes(h))) : [];
}
/** The menu without the pages put away (the open page always stays), and how many were left out. */
export function shorterNav(nav: NavGroup[], hidden: string[], active?: string): { nav: NavGroup[]; left: number } {
  const away = (i: NavLink | NavSoon) => isNavLink(i) && i.href !== active && hidden.includes(i.href);
  return { nav: nav.map((g) => ({ ...g, items: g.items.filter((i) => !away(i)) })).filter((g) => g.items.length), left: nav.reduce((n, g) => n + g.items.filter(away).length, 0) };
}
