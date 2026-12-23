import { ForbiddenException, UnauthorizedException } from '../../http/exceptions';
import type { Request, Response } from 'express';
import { NAV, isNavLink, navFor, resolvePermissions, type NavGroup } from '@ubos/shared';
import { SessionService } from '../../auth/sessions';
import { DbService } from '../../common/db.service';
import { auth, ctx } from '../../common/context';
import { CustomService } from '../custom/custom.service';
import { withDevice } from './mobile.controller';
import { controller, header } from '../../http/router';

const web = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',')[0].trim().replace(/\/+$/, '');

/**
 * The website's features inside the phone app: the menu the person has on the website, and a website session for the
 * pages the app opens in itself (and for the website's API), so nobody signs in twice.
 */
export class MobileWebController {
  constructor(private db: DbService, private sessions: SessionService, private custom: CustomService) {}

  /** The website's side menu for this person, in one business line (X-Workspace) or across the organization. */
  menu(authz: string, workspace: string | undefined) {
    return withDevice(this.db, authz, async () => {
      const a = auth();
      const organizationView = a.assignments.some((r) => r.workspaceId === null);
      const workspaces = await this.db.tenant((tx) => tx.workspace.findMany({ where: { id: { in: a.accessibleWorkspaceIds } }, orderBy: { name: 'asc' }, select: { id: true, name: true } }));
      // A business line this person no longer has falls back to the organization view, or to the first one they work in.
      const workspaceId = workspaces.find((w) => w.id === workspace)?.id ?? (organizationView ? null : workspaces[0]?.id ?? null);
      const permissions = resolvePermissions(a.assignments, { workspaceId, features: a.features });
      ctx().auth = { ...a, workspaceId, permissions };
      const modules = permissions['custom.record.view'] && a.features.has('svc.custom_modules') ? await this.db.tenant((tx) => this.custom.visibleObjects(tx)) : [];
      const own: NavGroup[] = modules.length ? [{ id: 'custom', title: 'My modules', items: modules.map((m) => ({ href: `/app/records/${m.key}`, label: m.pluralName, icon: m.icon, perm: 'custom.record.view' })) }] : [];
      const groups = navFor([NAV[0], ...own, ...NAV.slice(1)], a.features, (p) => !!permissions[p as keyof typeof permissions]);
      return {
        web: web(), workspaceId, organizationView, workspaces,
        groups: groups.map((g) => ({ id: g.id, title: g.title ?? null, items: g.items.filter(isNavLink).map((i) => ({ href: i.href, label: i.label, icon: i.icon })) })).filter((g) => g.items.length),
        canCustomers: a.features.has('module.crm') && !!permissions['crm.customer.view'],
      };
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
    }));
  }
}

/** Routes of MobileWebController (Express). */
export const MobileWebRoutes = controller({ prefix: 'mobile/v1', create: (get) => new MobileWebController(get(DbService), get(SessionService), get(CustomService)) }, (r, c) => {
  r.get('menu', {}, (req) => c.menu(header(req, 'authorization'), header(req, 'x-workspace') || undefined));
  r.post('web-session', { status: 200 }, (req, res) => c.session(header(req, 'authorization'), req, res));
});
