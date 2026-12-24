/**
 * The app's menu, in one place: the website's side menu and the phone app's Menu tab (GET /mobile/v1/menu) both read
 * it, so a page added here shows up in both.
 */
export type NavLink = { href: string; label: string; icon: string; perm: string; feature?: string };
export type NavSoon = { label: string; icon: string; phase: number };
// `feature`: the licence module the group belongs to. When the organization's licence does not include it, the whole
// group is hidden (the API refuses it too). An item's own `feature` replaces the group's.
export type NavGroup = { id: string; title?: string; startClosed?: boolean; feature?: string; items: (NavLink | NavSoon)[] };

// One group per licence module (Platform Console → customer → Modules), in the order people work.
export const NAV: NavGroup[] = [
  { id: 'work', items: [
    { href: '/app/dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
    { href: '/app/reports', label: 'Reports', icon: 'trend', perm: 'dashboard.view' },
    { href: '/app/forecast', label: 'Forecast', icon: 'flag', perm: 'crm.lead.view', feature: 'module.crm' },
    { href: '/app/journeys', label: 'Journeys', icon: 'trend', perm: 'dashboard.view' },
    { href: '/app/goals', label: 'Goals', icon: 'flag', perm: 'dashboard.view' },
    { href: '/app/chat', label: 'Team chat', icon: 'forum', perm: '' },
    { href: '/app/business-setup', label: 'Start a business', icon: 'flag', perm: 'business.view' },
    { href: '/app/brand-kit', label: 'Brand kit', icon: 'star', perm: 'business.view' },
    { href: '/app/calendar', label: 'Calendar & Tasks', icon: 'calendar', perm: 'crm.lead.view', feature: 'module.crm' },
  ] },
  { id: 'sales', title: 'Leads & Sales', feature: 'module.crm', items: [
    { href: '/app/leads', label: 'Leads', icon: 'funnel', perm: 'crm.lead.view' },
    { href: '/app/lists', label: 'Lead lists', icon: 'list', perm: 'crm.lead.view' },
    { href: '/app/grid', label: 'Spreadsheet view', icon: 'board', perm: 'crm.lead.view' },
    { href: '/app/customers', label: 'Customers', icon: 'hr', perm: 'crm.customer.view' },
    { href: '/app/bulk', label: 'Bulk tools', icon: 'upload', perm: 'crm.lead.view' },
    { href: '/app/lead-rules', label: 'Lead rules', icon: 'funnel', perm: 'crm.routing.manage' },
    { href: '/app/forms', label: 'Salesform', icon: 'form', perm: 'crm.lead.view' },
    { href: '/app/products', label: 'Products & prices', icon: 'tag', perm: 'crm.lead.view' },
    { href: '/app/gallery', label: 'Gallery', icon: 'share', perm: 'crm.lead.view' },
    { href: '/app/booking', label: 'Booking links', icon: 'clock', perm: 'crm.booking.manage' },
    { href: '/app/contracts', label: 'Contracts', icon: 'form', perm: 'crm.lead.view' },
    { href: '/app/processes', label: 'Processes', icon: 'tree', perm: 'crm.lead.view' },
    { href: '/app/approvals', label: 'Approvals', icon: 'check', perm: 'crm.lead.view' },
    { href: '/app/access', label: 'Access & renewals', icon: 'unlock', perm: 'crm.access.view' },
    { href: '/app/orders', label: 'Sales orders', icon: 'receipt', perm: 'crm.order.view' },
    { href: '/app/shipments', label: 'Courier', icon: 'pin', perm: 'crm.order.view', feature: 'svc.courier' },
    { href: '/app/my-incentives', label: 'My incentives', icon: 'star', perm: 'incentive.view' },
    { href: '/app/incentives', label: 'Sales incentives', icon: 'trend', perm: 'incentive.manage' },
  ] },
  { id: 'comm', title: 'Follow-ups & Calling', feature: 'module.followups', items: [
    { href: '/app/calls', label: 'Calls', icon: 'calls', perm: 'crm.lead.view' },
    { href: '/app/ivr', label: 'IVR & routing', icon: 'tree', perm: 'crm.routing.manage', feature: 'module.telephony' },
    { href: '/app/campaigns', label: 'Call campaigns', icon: 'checklist', perm: 'crm.lead.update' },
    { href: '/app/outreach', label: 'SMS & Email', icon: 'mail', perm: 'crm.message.send' },
    { href: '/app/inbox', label: 'Inbox', icon: 'forum', perm: 'crm.whatsapp.chat', feature: 'module.whatsapp' },
    { href: '/app/chatbot', label: 'Chatbot & web chat', icon: 'ai', perm: 'crm.chatbot.manage', feature: 'module.whatsapp' },
  ] },
  { id: 'marketing', title: 'Marketing', feature: 'module.marketing', items: [
    { href: '/app/email-campaigns', label: 'Email campaigns', icon: 'megaphone', perm: 'marketing.manage' },
    { href: '/app/website', label: 'Website', icon: 'dashboard', perm: 'marketing.manage', feature: 'svc.website' },
    { href: '/app/landing-pages', label: 'Landing pages', icon: 'form', perm: 'marketing.manage' },
    { href: '/app/tracking', label: 'Website visitors', icon: 'trend', perm: 'marketing.manage' },
    { href: '/app/roi', label: 'Source ROI', icon: 'finance', perm: 'marketing.manage' },
  ] },
  { id: 'support', title: 'Help desk', feature: 'module.support', items: [
    { href: '/app/tickets', label: 'Tickets', icon: 'chat', perm: 'support.ticket.view' },
    { href: '/app/knowledge', label: 'Knowledge base', icon: 'form', perm: 'support.ticket.view' },
    { href: '/app/surveys', label: 'Surveys & ratings', icon: 'star', perm: 'support.ticket.view', feature: 'svc.surveys' },
    { href: '/app/portal', label: 'Customer portal', icon: 'share', perm: 'portal.manage', feature: 'module.crm' },
  ] },
  { id: 'finance', title: 'Accounts & Finance', feature: 'module.finance', items: [
    { href: '/app/invoices', label: 'Invoices', icon: 'receipt', perm: 'finance.invoice.view' },
    { href: '/app/loyalty', label: 'Loyalty points', icon: 'star', perm: 'finance.invoice.view', feature: 'svc.loyalty' },
    { href: '/app/memberships', label: 'Memberships', icon: 'star', perm: 'finance.invoice.view', feature: 'svc.memberships' },
    { href: '/app/checkout', label: 'Checkout & coupons', icon: 'tag', perm: 'finance.invoice.view', feature: 'svc.checkout' },
    { href: '/app/collections', label: 'Collections', icon: 'finance', perm: 'finance.invoice.view' },
    { href: '/app/expenses', label: 'Expenses', icon: 'list', perm: 'finance.expense.manage' },
    { href: '/app/purchases', label: 'Purchases & suppliers', icon: 'tag', perm: 'purchase.view', feature: 'svc.purchases' },
    { href: '/app/gst-returns', label: 'GST returns', icon: 'clipboard', perm: 'gst.view', feature: 'svc.gst' },
    { href: '/app/tax-docs', label: 'E-invoices & e-way bills', icon: 'receipt', perm: 'taxdoc.manage', feature: 'svc.einvoice' },
    { href: '/app/pnl', label: 'Profit & loss', icon: 'trend', perm: 'finance.pnl.view' },
    { href: '/app/accounting', label: 'Accounting sync', icon: 'refresh', perm: 'finance.accounting' },
    { href: '/app/inventory', label: 'Inventory', icon: 'integrations', perm: 'inventory.view', feature: 'module.inventory' },
  ] },
  { id: 'people', title: 'HR & Payroll', feature: 'module.hrms', items: [
    { href: '/app/me/attendance', label: 'My attendance', icon: 'clock', perm: '', feature: 'svc.hr_attendance' },
    { href: '/app/my-payslips', label: 'My payslips', icon: 'receipt', perm: '', feature: 'svc.hr_payroll' },
    { href: '/app/hr', label: 'Employees', icon: 'hr', perm: 'hr.employee.view' },
    { href: '/app/hr/attendance', label: 'Attendance', icon: 'calendar', perm: 'hr.attendance.view' },
    { href: '/app/hr/leave', label: 'Leave', icon: 'checklist', perm: 'hr.leave.approve' },
    { href: '/app/hr/assets', label: 'Assets', icon: 'tag', perm: 'hr.asset.manage' },
    { href: '/app/payroll', label: 'Payroll', icon: 'finance', perm: 'payroll.view' },
  ] },
  { id: 'projects', title: 'Projects', feature: 'module.projects', items: [
    { href: '/app/projects', label: 'Projects', icon: 'checklist', perm: 'project.view' },
    { href: '/app/timesheet', label: 'Timesheet', icon: 'calendar', perm: 'project.time.log' },
  ] },
  { id: 'field', title: 'Field, events & partners', items: [
    { href: '/app/field', label: 'Field visits', icon: 'pin', perm: 'field.work', feature: 'module.field' },
    { href: '/app/events', label: 'Events & workshops', icon: 'calendar', perm: 'events.checkin', feature: 'module.events' },
    { href: '/app/courses', label: 'Courses', icon: 'list', perm: 'events.manage', feature: 'svc.courses' },
    { href: '/app/videos', label: 'Class videos', icon: 'play', perm: 'events.manage', feature: 'svc.class_videos' },
    { href: '/app/tests', label: 'Tests & assignments', icon: 'check', perm: 'events.manage', feature: 'svc.tests' },
    { href: '/app/batches', label: 'Batches & attendance', icon: 'checklist', perm: 'events.checkin', feature: 'svc.batches' },
    { href: '/app/certificates', label: 'Certificates', icon: 'star', perm: 'events.manage', feature: 'svc.certificates' },
    { href: '/app/partners', label: 'Partners & dealers', icon: 'share', perm: 'partner.view', feature: 'module.partners' },
  ] },
  { id: 'automations', title: 'Automation & Apps', startClosed: true, items: [
    { href: '/app/automation/flows', label: 'Workflows', icon: 'tree', perm: 'crm.automation.manage', feature: 'module.workflows' },
    { href: '/app/automation', label: 'Rules & sequences', icon: 'bolt', perm: 'crm.automation.manage', feature: 'module.workflows' },
    { href: '/app/automation/schedules', label: 'Schedules', icon: 'calendar', perm: 'dashboard.view' },
    { href: '/app/automation/api-templates', label: 'API templates', icon: 'code', perm: 'crm.automation.manage', feature: 'module.workflows' },
    { href: '/app/developer', label: 'Webhooks & API', icon: 'share', perm: 'integrations.developer', feature: 'module.integrations' },
    { href: '/app/marketplace', label: 'App marketplace', icon: 'board', perm: 'org.apps.manage' },
    { href: '/app/integrations', label: 'Apps', icon: 'integrations', perm: 'integrations.view', feature: 'module.integrations' },
    { href: '/app/chat-apps', label: 'Slack & Teams', icon: 'chat', perm: 'integrations.manage', feature: 'module.integrations' },
    { href: '/app/connected', label: 'Connected accounts', icon: 'share', perm: 'crm.message.send' },
    { href: '/app/ai-connections', label: 'AI assistants', icon: 'share', perm: 'crm.lead.view' },
    { href: '/app/extension', label: 'Browser extension', icon: 'integrations', perm: 'crm.lead.view' },
  ] },
  { id: 'ai', title: 'AI', feature: 'module.ai', items: [
    { href: '/app/ai', label: 'AI assistant', icon: 'star', perm: 'ai.manage' },
    { href: '/app/ai-agents', label: 'AI agents', icon: 'star', perm: 'ai.agent.use' },
  ] },
  { id: 'org', title: 'Settings', startClosed: true, items: [
    { href: '/app/setup', label: 'Setup Guide', icon: 'checklist', perm: 'org.workspace.manage' },
    { href: '/app/workspaces', label: 'Business lines', icon: 'workspaces', perm: 'org.workspace.view' },
    { href: '/app/users', label: 'Users', icon: 'leads', perm: 'org.user.view' },
    { href: '/app/roles', label: 'Roles & Permissions', icon: 'audit', perm: 'org.user.view' },
    { href: '/app/org', label: 'Org Structure', icon: 'tenants', perm: 'org.user.view' },
    { href: '/app/custom-objects', label: 'Custom modules', icon: 'board', perm: 'custom.object.manage' },
    { href: '/app/privacy', label: 'Privacy & data requests', icon: 'lock', perm: 'privacy.manage' },
    { href: '/app/audit', label: 'Audit Log', icon: 'history', perm: 'audit.view' },
    { href: '/app/settings/security', label: 'Security Policy', icon: 'lock', perm: 'org.security.manage' },
    { href: '/app/security-centre', label: 'Security centre', icon: 'lock', perm: 'org.security.manage' },
    { href: '/app/compliance', label: 'Compliance (ISO 27001)', icon: 'checklist', perm: 'compliance.view' },
    { href: '/app/sandbox', label: 'Sandbox', icon: 'board', perm: 'org.sandbox.manage' },
    { href: '/app/billing', label: 'Billing & Licences', icon: 'receipt', perm: 'org.billing.manage' },
  ] },
];
export const isNavLink = (i: NavLink | NavSoon): i is NavLink => 'href' in i;

/** The menu one person sees: pages their licence and role open, without empty groups. */
export function navFor(nav: NavGroup[], features: Iterable<string>, can: (perm: string) => boolean): NavGroup[] {
  const on = new Set(features);
  const open = (i: NavLink, g: NavGroup) => { const f = i.feature ?? g.feature; return (!f || on.has(f)) && (!i.perm || can(i.perm)); };
  return nav.map((g) => ({ ...g, items: g.items.filter((i) => !isNavLink(i) || open(i, g)) })).filter((g) => g.items.length);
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

// ── A shorter menu per business line (8.10). Only the menu: rights and links stay as they are. ──
/** Pages that fit some businesses and not others. Everything else always stays in the menu. */
export const BUSINESS_PAGES = [
  '/app/journeys', '/app/grid', '/app/gallery', '/app/booking', '/app/contracts', '/app/access', '/app/orders', '/app/shipments', '/app/incentives', '/app/my-incentives',
  '/app/ivr', '/app/campaigns', '/app/inventory', '/app/projects', '/app/timesheet', '/app/field', '/app/events', '/app/videos', '/app/courses', '/app/tests', '/app/batches', '/app/certificates', '/app/partners',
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
