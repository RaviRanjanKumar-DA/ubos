'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api, ApiError, session } from '@/lib/api';
import { Icon } from './Icon';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import { Bell } from './Bell';
import { useLive } from '@/lib/live';
import { Search, PageLink } from './Search';
import { moduleIcon } from './custom/RecordField';
import { setLanguage, t, language as currentLanguage } from '@/lib/i18n';
import { signInTo } from '@/lib/sandbox';
import { screenLanguage, sandboxTimeLeft, LANGUAGES, SCREEN_LANGUAGES } from '@ubos/shared';
import { LogoMark } from '@/components/Logo';

export interface Me {
  user: { id: string; name: string; email: string; language?: string | null };
  tenant: { name: string; defaultLanguage?: string; slug: string; status: string; plan?: string; trialEndsAt?: string | null; billing?: { phase: string; endsAt: string; graceEndsAt: string; daysLeft: number } | null; sandbox?: { liveName: string; liveSlug: string; expiresAt: string } | null };
  roles: { role: string; workspaceId: string | null }[];
  workspaces: { id: string; name: string; slug: string }[];
  currentWorkspaceId: string | null;
  permissions: Record<string, string>;
  features: string[];
  security: { totpEnabled: boolean; mustChangePassword: boolean; mfaSetupRequired: boolean };
}

interface ShellCtx {
  me: Me;
  can: (perm: string) => boolean;
  /** Changes whenever the workspace switches, so pages can refetch. */
  version: number;
  switchWorkspace: (id: string) => Promise<void>;
}
const Ctx = createContext<ShellCtx | null>(null);
export const useShell = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useShell outside AppShell');
  return c;
};

type NavLink = { href: string; label: string; icon: string; perm: string; feature?: string };
type NavSoon = { label: string; icon: string; phase: number };
// `feature`: the licence module the group belongs to. When the organization's licence does not include it, the whole
// group is hidden (the API refuses it too). An item's own `feature` replaces the group's.
type NavGroup = { id: string; title?: string; startClosed?: boolean; feature?: string; items: (NavLink | NavSoon)[] };

// One group per licence module (Platform Console → customer → Modules), in the order people work.
const NAV: NavGroup[] = [
  { id: 'work', items: [
    { href: '/app/dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
    { href: '/app/reports', label: 'Reports', icon: 'trend', perm: 'dashboard.view' },
    { href: '/app/forecast', label: 'Forecast', icon: 'flag', perm: 'crm.lead.view', feature: 'module.crm' },
    { href: '/app/journeys', label: 'Journeys', icon: 'trend', perm: 'dashboard.view' },
    { href: '/app/goals', label: 'Goals', icon: 'flag', perm: 'dashboard.view' },
    { href: '/app/chat', label: 'Team chat', icon: 'forum', perm: '' },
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
    { href: '/app/landing-pages', label: 'Landing pages', icon: 'form', perm: 'marketing.manage' },
    { href: '/app/tracking', label: 'Website visitors', icon: 'trend', perm: 'marketing.manage' },
    { href: '/app/roi', label: 'Source ROI', icon: 'finance', perm: 'marketing.manage' },
  ] },
  { id: 'support', title: 'Help desk', feature: 'module.support', items: [
    { href: '/app/tickets', label: 'Tickets', icon: 'chat', perm: 'support.ticket.view' },
    { href: '/app/knowledge', label: 'Knowledge base', icon: 'form', perm: 'support.ticket.view' },
    { href: '/app/portal', label: 'Customer portal', icon: 'share', perm: 'portal.manage', feature: 'module.crm' },
  ] },
  { id: 'finance', title: 'Accounts & Finance', feature: 'module.finance', items: [
    { href: '/app/invoices', label: 'Invoices', icon: 'receipt', perm: 'finance.invoice.view' },
    { href: '/app/collections', label: 'Collections', icon: 'finance', perm: 'finance.invoice.view' },
    { href: '/app/expenses', label: 'Expenses', icon: 'list', perm: 'finance.expense.manage' },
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
    { href: '/app/videos', label: 'Class videos', icon: 'play', perm: 'events.manage', feature: 'module.events' },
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
const isLink = (i: NavLink | NavSoon): i is NavLink => 'href' in i;

const NAV_KEY = 'ubos.nav';
function readNav(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(NAV_KEY) ?? '{}'); } catch { return {}; }
}

/** Gives each list cell its column name, so wide tables can show as cards on a phone. Tables with typing boxes (edit grids) stay as tables. */
function stampTables(root: HTMLElement) {
  root.querySelectorAll<HTMLTableElement>('table.table:not(.compact):not(.lb-table)').forEach((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((h) => h.textContent?.trim() ?? '');
    if (!heads.length || t.querySelector('tbody input.input')) { t.removeAttribute('data-cards'); return; }
    t.setAttribute('data-cards', '');
    t.querySelectorAll('tbody tr').forEach((row) => {
      let col = 0;
      for (const cell of Array.from(row.children) as HTMLTableCellElement[]) {
        const label = heads[col] ?? '';
        if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label);
        col += cell.colSpan || 1;
      }
    });
  });
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const [searching, setSearching] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const theme = useTheme();
  const [navOpen, setNavOpen] = useState<Record<string, boolean>>({});
  // Desktop: the side menu can be hidden for more room; remembered on this device.
  const [navHidden, setNavHidden] = useState(false);
  useEffect(() => { try { setNavHidden(localStorage.getItem('ubos.navHidden') === '1'); } catch { /* private window */ } }, []);
  // Team chat unread count for the menu: on load, every minute, and soon after a live chat event.
  const [chatUnread, setChatUnread] = useState(0);
  const hasMeForChat = !!me;
  const chatTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadChatUnread = useCallback(() => { api<{ unread: number }>('/api/v1/chat/unread', { noWorkspace: true }).then((r) => setChatUnread(r.unread)).catch(() => undefined); }, []);
  useEffect(() => {
    if (!hasMeForChat) return;
    loadChatUnread();
    const t = setInterval(loadChatUnread, 60_000);
    return () => clearInterval(t);
  }, [hasMeForChat, loadChatUnread, pathname]);
  useLive((e) => {
    if (e.type !== 'chat.message' || !hasMeForChat) return;
    if (chatTimer.current) clearTimeout(chatTimer.current);
    chatTimer.current = setTimeout(loadChatUnread, 1500);
  });
  // Custom modules (6.1) open to this person here: their own menu group, refreshed when the business line changes.
  const [modules, setModules] = useState<{ key: string; pluralName: string; icon: string }[]>([]);
  const canRecords = !!me?.permissions['custom.record.view'];
  useEffect(() => {
    if (!canRecords) { setModules([]); return; }
    api<{ key: string; pluralName: string; icon: string }[]>('/api/v1/custom-objects').then(setModules).catch(() => setModules([]));
  }, [canRecords, version, me?.currentWorkspaceId]);
  const toggleMenu = () => {
    if (window.matchMedia('(max-width: 860px)').matches) return setOpen(!open);
    const next = !navHidden;
    setNavHidden(next);
    try { localStorage.setItem('ubos.navHidden', next ? '1' : '0'); } catch { /* private window */ }
  };
  const contentRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!session.get()) return router.replace('/login');
    try {
      const m = await api<Me>('/api/v1/auth/me');
      // Users whose roles are all workspace-limited have no organization view: open their first workspace.
      if (!m.currentWorkspaceId && !m.roles.some((r) => r.workspaceId === null) && m.workspaces.length) {
        session.setWorkspace(m.workspaces[0].id);
        return load();
      }
      setMe(m);
      // Organization policy: a new password or 2FA setup comes before any other screen.
      if ((m.security.mustChangePassword || m.security.mfaSetupRequired) && !window.location.pathname.startsWith('/app/security')) {
        router.replace(`/app/security?reason=${m.security.mustChangePassword ? 'password' : 'mfa'}`);
      } else if (m.tenant.status === 'expired' && m.permissions['org.billing.manage'] && !window.location.pathname.startsWith('/app/billing')) {
        // A paused account only opens Billing.
        router.replace('/app/billing');
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.code === 'TENANT_SUSPENDED' || e.code === 'IP_NOT_ALLOWED')) {
        session.set(null);
        return router.replace('/login');
      }
      if (e instanceof ApiError && e.code === 'WORKSPACE_FORBIDDEN') {
        session.setWorkspace(null);
        return load();
      }
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  // A business line was added, renamed or archived: refresh the switcher at the top.
  useEffect(() => {
    const again = () => { load(); };
    window.addEventListener('ubos:workspaces-changed', again);
    return () => window.removeEventListener('ubos:workspaces-changed', again);
  }, [load]);

  useEffect(() => { setNavOpen(readNav()); }, []);

  // Ctrl+K (Cmd+K on a Mac) opens search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hasMe = !!me;
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    let frame = 0;
    const run = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => stampTables(root)); };
    run();
    const watcher = new MutationObserver(run);
    watcher.observe(root, { childList: true, subtree: true });
    return () => { watcher.disconnect(); cancelAnimationFrame(frame); };
  }, [hasMe]);

  function toggleGroup(id: string, isOpen: boolean) {
    const next = { ...navOpen, [id]: !isOpen };
    setNavOpen(next);
    try { localStorage.setItem(NAV_KEY, JSON.stringify(next)); } catch { /* only a convenience */ }
  }

  async function switchWorkspace(id: string) {
    session.setWorkspace(id || null);
    await load();
    setVersion((v) => v + 1);
  }

  async function logout() {
    await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    session.set(null);
    router.replace('/login');
  }

  if (error) return <div className="content"><div className="error">{error}</div></div>;
  if (!me) return <div className="content muted">{t('Loading…')}</div>;
  // Screen language (6.2): set before any page renders; changing it reloads.
  const lang = screenLanguage(me.user.language, me.tenant.defaultLanguage);
  if (currentLanguage() !== lang) setLanguage(lang);
  const changeLanguage = async (l: string) => {
    await api('/api/v1/languages/me', { method: 'PATCH', body: { language: l || null } }).catch(() => undefined);
    window.location.reload();
  };

  const can = (perm: string) => (perm.startsWith('feature:') ? me.features.includes(perm.slice(8)) : !!me.permissions[perm]);
  const hasOrgRole = me.roles.some((r) => r.workspaceId === null);

  const nav: NavGroup[] = modules.length ? [NAV[0], { id: 'custom', title: 'My modules', items: modules.map((m) => ({ href: `/app/records/${m.key}`, label: m.pluralName, icon: moduleIcon(m.icon), perm: 'custom.record.view' })) }, ...NAV.slice(1)] : NAV;
  const hasModule = (f: string | undefined) => !f || me.features.includes(f);
  const groups = nav.map((g) => ({ ...g, items: g.items.filter((i) => !isLink(i) || (hasModule(i.feature ?? g.feature) && (!i.perm || can(i.perm)))) })).filter((g) => g.items.length);
  // The closest matching link is the active one, so /app/hr/assets does not also light up /app/hr.
  const activeHref = groups.flatMap((g) => g.items).filter(isLink).map((i) => i.href).filter((h) => pathname === h || pathname.startsWith(`${h}/`)).sort((x, y) => y.length - x.length)[0];
  const pages: PageLink[] = groups.flatMap((g) => g.items.filter(isLink).map((i) => (g.id === 'custom' ? i : { ...i, label: t(i.label) })));
  pages.push({ href: '/app/security', label: 'My Security', icon: 'lock' });

  return (
    <Ctx.Provider value={{ me, can, version, switchWorkspace }}>
      <div className={`shell ${navHidden ? 'nav-hidden' : ''}`}>
        <aside className={`sidebar ${open ? 'open' : ''}`}>
          <div className="brand"><LogoMark tone="dark" size={32} className="logo" /> <span className="ubos-word">UBOS</span></div>
          {groups.map((g) => {
            const hasActive = g.items.some((i) => isLink(i) && i.href === activeHref);
            const isOpen = !g.title || hasActive || (navOpen[g.id] ?? !g.startClosed);
            return (
              <div key={g.id}>
                {g.title && (
                  <button className={`nav-section ${isOpen ? '' : 'closed'}`} aria-expanded={isOpen} onClick={() => toggleGroup(g.id, isOpen)}>
                    {t(g.title)} <Icon name="chevron" />
                  </button>
                )}
                {isOpen && g.items.map((item) => (isLink(item) ? (
                  <Link key={item.href} href={item.href} className={`nav-item ${item.href === activeHref ? 'active' : ''}`} onClick={() => setOpen(false)}>
                    <Icon name={item.icon} /> {g.id === 'custom' ? item.label : t(item.label)}
                    {item.href === '/app/chat' && chatUnread > 0 && <span className="nav-count" aria-label={`${chatUnread} unread`}>{chatUnread > 99 ? '99+' : chatUnread}</span>}
                  </Link>
                ) : (
                  <div key={item.label} className="nav-item locked">
                    <Icon name={item.icon} /> {t(item.label)}
                    <span className="nav-soon">{t('Phase {n}', { n: item.phase })}</span>
                  </div>
                )))}
              </div>
            );
          })}
        </aside>
        <div className="drawer-shade" onClick={() => setOpen(false)} />
        <div className="main">
          <header className="topbar">
            <button className="btn ghost sm menu-btn" onClick={toggleMenu} aria-label={navHidden ? t('Show menu') : t('Menu')} title={navHidden ? 'Show the side menu' : 'Hide the side menu'}><Icon name="menu" /></button>
            <div className="ws-switch">
              <select value={me.currentWorkspaceId ?? ''} onChange={(e) => switchWorkspace(e.target.value)} aria-label={t('Switch workspace')}>
                {hasOrgRole && <option value="">{t('All business lines')}</option>}
                {!hasOrgRole && !me.currentWorkspaceId && <option value="">{t('Select a workspace…')}</option>}
                {me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              {me.permissions['org.workspace.manage'] === 'ORGANIZATION' && (
                <Link href="/app/workspaces" className="btn ghost sm flex-none" aria-label={t('Add or rename business lines')} title={t('Add or rename business lines')}><Icon name="edit" /></Link>
              )}
            </div>
            <button className="search-btn" onClick={() => setSearching(true)} aria-label={t('Search')}>
              <Icon name="search" /><span>{t('Search leads, customers or pages')}</span><kbd>Ctrl K</kbd>
            </button>
            <div className="spacer" />
            {can('crm.lead.view') && <Bell version={version} />}
            <div className="user-wrap">
              <button className="avatar" aria-label={t('Account menu')} aria-expanded={userOpen} onClick={() => setUserOpen(!userOpen)}>
                {me.user.name.slice(0, 1).toUpperCase()}
              </button>
              {userOpen && (
                <>
                  <div className="pop-shade" onClick={() => setUserOpen(false)} />
                  <div className="user-menu">
                    <div className="user-who">
                      <b>{me.user.name}</b>
                      <div className="small muted">{me.user.email}</div>
                      <div className="small muted">{me.tenant.name}{me.tenant.plan ? ` · ${me.tenant.plan}` : ''}</div>
                    </div>
                    <div className="theme-pick" role="radiogroup" aria-label={t('Theme')}>
                      {([['light', 'Light'], ['dark', 'Dark'], ['system', 'System']] as [ThemeChoice, string][]).map(([k, l]) => <button key={k} role="radio" aria-checked={theme.choice === k} className={`theme-opt${theme.choice === k ? ' on' : ''}`} onClick={() => theme.set(k)}>{t(l)}</button>)}
                    </div>
                    <label className="user-lang">
                      <span className="small muted">{t('Language')}</span>
                      <select className="input" value={me.user.language ?? ''} onChange={(e) => changeLanguage(e.target.value)} aria-label={t('Language')}>
                        <option value="">{t('Organization default')} ({LANGUAGES[(me.tenant.defaultLanguage ?? 'en') as keyof typeof LANGUAGES]?.native ?? 'English'})</option>
                        {SCREEN_LANGUAGES.map((c) => <option key={c} value={c}>{LANGUAGES[c].native}</option>)}
                      </select>
                    </label>
                    <Link href="/app/security" className="user-link" onClick={() => setUserOpen(false)}><Icon name="lock" /> {t('My Security')}</Link>
                    <button className="user-link" onClick={logout}><Icon name="logout" /> {t('Sign out')}</button>
                  </div>
                </>
              )}
            </div>
          </header>
          <div className="content" ref={contentRef}>
            <SandboxBanner me={me} />
            <BillingBanner me={me} canPay={can('org.billing.manage')} />
            {me.tenant.status === 'expired' && !can('org.billing.manage') ? <div className="card empty">Your organization&apos;s UBOS subscription has ended. Ask your admin to renew it; nothing has been deleted.</div> : children}
          </div>
        </div>
      </div>
      {searching && <Search pages={pages} canLeads={can('crm.lead.view')} canCustomers={can('crm.customer.view')} onClose={() => setSearching(false)} />}
    </Ctx.Provider>
  );
}

/** Inside a sandbox (7.3): a strip on every page so nobody mistakes it for the live organization. */
function SandboxBanner({ me }: { me: Me }) {
  const s = me.tenant.sandbox;
  if (!s) return null;
  return (
    <div className="billing-banner sandbox" role="status">
      <span><b>{t('Sandbox')}</b> · {t('A test copy of {org}. Customers never see what you do here; emails go only to your team.', { org: s.liveName })}</span>
      <span className="flex items-center gap-2"><span className="small">{sandboxTimeLeft(s.expiresAt)}</span><button className="btn sm" onClick={() => signInTo(s.liveSlug)}>{t('Back to live')}</button></span>
    </div>
  );
}

/** Trial ending soon, grace days or a paused account: a strip above every page, with a link to Billing for admins. */
function BillingBanner({ me, canPay }: { me: Me; canPay: boolean }) {
  const b = me.tenant.billing;
  if (!b || (b.phase === 'trial' && b.daysLeft > 7) || b.phase === 'active') return null;
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const text = b.phase === 'trial' ? (b.daysLeft === 0 ? t('Your free trial ends today.') : t('Your free trial ends in {days}.', { days: days(b.daysLeft) }))
    : b.phase === 'grace' ? `Your subscription has ended. Everything keeps working for ${days(b.daysLeft)} more, then the account pauses.`
    : 'Your account is paused. Renew to open everything again; nothing has been deleted.';
  return (
    <div className={`billing-banner ${b.phase}`}>
      <span>{text}</span>
      {canPay ? <Link href="/app/billing" className="btn sm">{b.phase === 'trial' ? t('Choose licences') : t('Renew now')}</Link> : <span className="small">{t('Ask your admin to renew.')}</span>}
    </div>
  );
}
