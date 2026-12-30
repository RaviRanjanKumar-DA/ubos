import { appendAudit } from '@ubos/database';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { BadRequestException, NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { SiteDomains, serverIps } from '../modules/website/site-domains';
import { PlatformGuard } from './console-guard';

/** Console (8.9): customers' domains to add to the server, the live ones, and removed ones to take off it. */
export class PlatformSiteDomainsController {
  constructor(private db: DbService, private domains: SiteDomains) {}

  async list() {
    const p = this.db.platform;
    const rows = await p.siteDomain.findMany({ where: { OR: [{ status: { in: ['dns', 'waiting', 'live'] } }, { status: 'off', hostRemovedAt: null }] }, orderBy: { createdAt: 'desc' }, take: 1000 });
    const names = new Map((await p.tenant.findMany({ where: { id: { in: rows.map((r) => r.tenantId) } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
    return {
      ip: (await serverIps())[0] ?? null,
      domains: rows.map((d) => ({ id: d.id, host: d.host, status: d.status, problem: d.problem, organization: names.get(d.tenantId) ?? '', tenantId: d.tenantId, createdAt: d.createdAt, checkedAt: d.checkedAt, liveAt: d.liveAt })),
    };
  }

  async check(id: string) { const d = await this.domains.check(id); return { status: d.status, problem: d.problem }; }

  /** The owner has taken a removed name off the server. */
  async takenOff(id: string) {
    return this.db.platform.$transaction(async (tx) => {
      const d = await tx.siteDomain.findUnique({ where: { id } });
      if (!d) throw new NotFoundException({ code: 'DOMAIN_NOT_FOUND', message: 'Domain not found' });
      if (d.status !== 'off') throw new BadRequestException({ code: 'DOMAIN_IN_USE', message: 'The customer still uses this domain' });
      await tx.siteDomain.update({ where: { id }, data: { hostRemovedAt: new Date() } });
      await appendAudit(tx, { tenantId: d.tenantId, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'site_domain', entityId: id, action: 'site_domain.taken_off', newValue: { host: d.host } });
      return { ok: true };
    });
  }
}
export const PlatformSiteDomainsRoutes = controller({ prefix: 'platform/v1/site-domains', guards: [PlatformGuard], create: (get) => new PlatformSiteDomainsController(get(DbService), get(SiteDomains)) }, (r, c) => {
  r.get('', { console: 'domains.view' }, () => c.list());
  r.post(':id/check', { console: 'domains.manage', status: 200 }, (req) => c.check(param(req, 'id')));
  r.post(':id/taken-off', { console: 'domains.manage', status: 200 }, (req) => c.takenOff(param(req, 'id')));
});
