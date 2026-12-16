import { NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { MCP_SCOPES, type McpScope } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { onlyKind, resourceFor } from './oauth';
import { controller, param } from '../../http/router';

const Settings = z.object({ mcpEnabled: z.boolean().optional(), mcpAllowWrite: z.boolean().optional() });
const view = (g: { id: string; clientName: string; scopes: string[]; createdAt: Date; lastUsedAt: Date | null; calls: number }) =>
  ({ id: g.id, client: g.clientName, scopes: g.scopes.map((s) => ({ value: s, label: MCP_SCOPES[s as McpScope] ?? s })), createdAt: g.createdAt, lastUsedAt: g.lastUsedAt, calls: g.calls });

/** AI assistants (6.8): my connections, and the organization switch and all connections for admins. */
export class AiConnectionsController {
  constructor(private db: DbService) {}

  mine() {
    return this.db.tenant(async (tx) => {
      const s = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      const grants = await tx.mcpGrant.findMany({ where: { userId: auth().userId, revokedAt: null, refreshExpiresAt: { gt: new Date() }, ...onlyKind(ctx().tenant!.slug, 'mcp') }, orderBy: { createdAt: 'desc' } });
      return { enabled: !!s?.mcpEnabled, allowWrite: s?.mcpAllowWrite ?? true, url: resourceFor(ctx().tenant!.slug), connections: grants.map(view) };
    });
  }

  revokeMine(id: string) {
    return this.db.tenant(async (tx) => {
      const g = await tx.mcpGrant.findFirst({ where: { id, userId: auth().userId, revokedAt: null, ...onlyKind(ctx().tenant!.slug, 'mcp') } });
      if (!g) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      await tx.mcpGrant.update({ where: { id }, data: { revokedAt: new Date(), revokedReason: 'revoked_by_user' } });
      await this.db.audit(tx, { entity: 'mcp_grant', entityId: id, action: 'mcp.revoked', oldValue: { client: g.clientName, userId: g.userId } });
      return { ok: true };
    });
  }

  all() {
    return this.db.tenant(async (tx) => {
      const s = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      const grants = await tx.mcpGrant.findMany({ where: { revokedAt: null, refreshExpiresAt: { gt: new Date() }, ...onlyKind(ctx().tenant!.slug, 'mcp') }, orderBy: { createdAt: 'desc' }, take: 500 });
      const users = new Map((await tx.user.findMany({ where: { id: { in: grants.map((g) => g.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { enabled: !!s?.mcpEnabled, allowWrite: s?.mcpAllowWrite ?? true, url: resourceFor(ctx().tenant!.slug), connections: grants.map((g) => ({ ...view(g), user: users.get(g.userId) ?? 'Former user' })) };
    });
  }

  /** Switching assistants off also ends every connection at once. */
  save(body: unknown) {
    const input = parse(Settings, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      await tx.organizationSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...input }, update: input });
      let ended = 0;
      if (input.mcpEnabled === false) ended = (await tx.mcpGrant.updateMany({ where: { revokedAt: null, ...onlyKind(ctx().tenant!.slug, 'mcp') }, data: { revokedAt: new Date(), revokedReason: 'switched_off' } })).count;
      await this.db.audit(tx, { entity: 'organization_setting', entityId: tenantId(), action: 'mcp.settings_changed', oldValue: { mcpEnabled: old?.mcpEnabled ?? false, mcpAllowWrite: old?.mcpAllowWrite ?? true }, newValue: { ...input, ended } });
      return { ok: true, ended };
    });
  }

  revoke(id: string) {
    return this.db.tenant(async (tx) => {
      const g = await tx.mcpGrant.findFirst({ where: { id, revokedAt: null, ...onlyKind(ctx().tenant!.slug, 'mcp') } });
      if (!g) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      await tx.mcpGrant.update({ where: { id }, data: { revokedAt: new Date(), revokedReason: 'revoked_by_admin' } });
      await this.db.audit(tx, { entity: 'mcp_grant', entityId: id, action: 'mcp.revoked', oldValue: { client: g.clientName, userId: g.userId } });
      return { ok: true };
    });
  }
}

/** Routes of AiConnectionsController (Express). */
export const AiConnectionsRoutes = controller({ prefix: 'api/v1/ai-connections', create: (get) => new AiConnectionsController(get(DbService)) }, (r, c) => {
  r.get('me', {}, () => c.mine());
  r.delete('me/:id', {}, (req) => c.revokeMine(param(req, 'id')));
  r.get('', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, () => c.all());
  r.put('settings', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.delete(':id', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.revoke(param(req, 'id')));
});
