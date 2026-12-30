import { ForbiddenException, UnauthorizedException } from '../../http/exceptions';
import type { Request, Response } from 'express';
import { NAV, hiddenFor, isNavLink, navFor, resolvePermissions, type NavGroup } from '@ubos/shared';
import { SessionService } from '../../auth/sessions';
import { DbService } from '../../common/db.service';
import { auth, ctx, type AuthInfo } from '../../common/context';
import { CustomService } from '../custom/custom.service';
import { withDevice } from './mobile.controller';
import { closedPages } from './push';
import { homeCards } from './mobile-home';
import { controller, header } from '../../http/router';

const web = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',')[0].trim().replace(/\/+$/, '');

/** What the person is here, in their admin's words: "Accounts", "RM, Trainer". */
function roleName(a: AuthInfo, workspaceId: string | null) {
  const now = new Date();
  const here = a.assignments.filter((r) => !(r.validFrom && r.validFrom > now) && !(r.validTo && r.validTo < now) && (workspaceId === null || r.workspaceId === null || r.workspaceId === workspaceId));
  return [...new Set(here.map((r) => r.roleName))].slice(0, 2).join(', ') || null;
}

type MenuGroup = { id: string; title: string | null; icon: string | null; items: { href: string; label: string; icon: string; section: string | null }[] };

const ORDER_PAGES = ['/app/orders', '/app/shipments', '/app/store', '/app/inventory'];
/** Orders and stock under one title of their own for people in operations, who have nothing else of Sales or Accounts. */
function ordersApart(groups: MenuGroup[]): MenuGroup[] {
  const alone = groups.filter((g) => g.items.every((i) => ORDER_PAGES.includes(i.href)));
  if (!alone.length) return groups;
  const own = { id: 'orders', title: 'Orders & Stock', icon: 'receipt', items: alone.flatMap((g) => g.items.map((i) => ({ ...i, section: null }))) };
  return groups.flatMap((g) => (g === alone[0] ? [own] : alone.includes(g) ? [] : [g]));
}

/**
 * The website's features inside the phone app: the menu the person has on the website, and a website session for the
 * pages the app opens in itself (and for the website's API), so nobody signs in twice.
 */
export class MobileWebController {
  constructor(private db: DbService, private sessions: SessionService, private custom: CustomService) {}

  /** Takes the permissions of the chosen business line; one this person no longer has falls back to the organization view, or to the first one they work in. */
  private async enter(workspace: string | undefined) {
    const a = auth();
    const organizationView = a.assignments.some((r) => r.workspaceId === null);
    const workspaces = await this.db.tenant((tx) => tx.workspace.findMany({ where: { id: { in: a.accessibleWorkspaceIds } }, orderBy: { name: 'asc' }, select: { id: true, name: true, menuHidden: true } }));
    const workspaceId = workspaces.find((w) => w.id === workspace)?.id ?? (organizationView ? null : workspaces[0]?.id ?? null);
    const closed = closedPages(a);
    ctx().auth = { ...a, workspaceId, permissions: resolvePermissions(a.assignments, { workspaceId, features: a.features }) };
    return { organizationView, workspaces, workspaceId, closed };
  }

  /** The website's side menu for this person, in one business line (X-Workspace) or across the organization. */
  menu(authz: string, workspace: string | undefined) {
    return withDevice(this.db, authz, async () => {
      const { organizationView, workspaces, workspaceId, closed } = await this.enter(workspace);
      const a = auth();
      const { permissions } = a;
      const modules = permissions['custom.record.view'] && a.features.has('svc.custom_modules') ? await this.db.tenant((tx) => this.custom.visibleObjects(tx)) : [];
      const own: NavGroup[] = modules.length ? [{ id: 'custom', title: 'My modules', icon: 'board', items: modules.map((m) => ({ href: `/app/records/${m.key}`, label: m.pluralName, icon: m.icon, perm: 'custom.record.view' })) }] : [];
      const groups = navFor([NAV[0], ...own, ...NAV.slice(1)], a.features, (p) => !!permissions[p as keyof typeof permissions]);
      return {
        web: web(), workspaceId, organizationView, workspaces: workspaces.map(({ id, name }) => ({ id, name })), role: roleName(a, workspaceId),
        groups: ordersApart(groups.map((g) => ({ id: g.id as string, title: g.title ?? null, icon: g.icon ?? null, items: g.items.filter(isNavLink).map((i) => ({ href: i.href, label: i.label, icon: i.icon, section: i.section ?? null })) })).filter((g) => g.items.length)),
        // Pages this business line put away (8.10): the app shows them behind "Show all pages".
        hidden: hiddenFor(workspaces, workspaceId),
        canCustomers: a.features.has('module.crm') && !!permissions['crm.customer.view'],
        // Pages closed in every business line: the app leaves out notifications that lead to them.
        closed,
      };
    });
  }

  /** The department cards of the app's Home: only for what this person's role opens in the chosen business line. */
  home(authz: string, workspace: string | undefined) {
    return withDevice(this.db, authz, async () => {
      const { workspaceId } = await this.enter(workspace);
      return { workspaceId, ...(await homeCards(this.db)) };
    });
  }

  /**
   * Signs this phone in to the website: sets the usual session cookies and answers with the access token. One session
   * per phone, renewed on every call; it ends when the phone is unpaired. Signing the phone out from "My Security",
   * or a new password, asks for a fresh sign-in in the app. The website's own checks (allowed networks, password
   * change, two-factor set-up, licence, role) apply to every request made with it.
   */
  session(authz: string, req: Request, res: Response) {
    return withDevice(this.db, authz, (d) => this.db.tenant(async (tx) => {
      const r = await this.sessions.forPhone(tx, { userId: d.userId, tenantId: d.tenantId, deviceId: d.id }, req, res);
      if (!r) throw new UnauthorizedException({ code: 'PHONE_SIGN_IN_AGAIN', message: 'You were signed out. Log in to the app again.' });
      if (r.opened) await this.db.audit(tx, { actorType: 'tenant_user', actorId: d.userId, entity: 'session', entityId: r.sessionId, action: 'auth.phone_session', newValue: { deviceId: d.id } });
      const org = ctx().tenant?.slug;
      if (!org) throw new ForbiddenException({ code: 'TENANT_REQUIRED', message: 'Organization not found' });
      return { org, web: web(), accessToken: r.accessToken, expiresInSec: r.expiresInSec };
    }), { always: true });
  }
}

/** Routes of MobileWebController (Express). */
export const MobileWebRoutes = controller({ prefix: 'mobile/v1', create: (get) => new MobileWebController(get(DbService), get(SessionService), get(CustomService)) }, (r, c) => {
  r.get('menu', {}, (req) => c.menu(header(req, 'authorization'), header(req, 'x-workspace') || undefined));
  r.get('home', {}, (req) => c.home(header(req, 'authorization'), header(req, 'x-workspace') || undefined));
  r.post('web-session', { status: 200 }, (req, res) => c.session(header(req, 'authorization'), req, res));
});
