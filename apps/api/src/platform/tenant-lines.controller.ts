import { ConflictException, ForbiddenException, NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { appendAudit, createWorkspace, workspaceNameTaken } from '@ubos/database';
import type { Tx } from '@ubos/database';
import { BUSINESS_LINES, lineRoom } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { LineName } from '../modules/workspaces.controller';
import { PlatformGuard } from './console-guard';
import { controller, param } from '../http/router';

const Template = z.string().max(40).optional();
const NewLine = z.object({ name: LineName, template: Template });
const LinePatch = z.object({ name: LineName.optional(), isArchived: z.boolean().optional() }).refine((v) => v.name !== undefined || v.isArchived !== undefined, 'Nothing to change');
const Id = z.string().uuid();

/**
 * The owner sets up and edits a customer organization's business lines (workspaces) from the Platform Console.
 * Uses the platform connection (no RLS), so every query names the organization explicitly; a business line id from
 * another organization is never found. The plan's limit applies here too: change the plan first to go above it.
 */
export class TenantLinesController {
  constructor(private db: DbService) {}

  private async org(tx: Tx, tenantId: string) {
    const t = await tx.tenant.findUnique({
      where: { id: parse(Id, tenantId) },
      select: { id: true, name: true, defaultLanguage: true, subscriptions: { include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' }, take: 1 } },
    });
    if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
    const used = await tx.workspace.count({ where: { tenantId: t.id, isArchived: false } });
    const plan = t.subscriptions[0]?.plan ?? null;
    return { tenant: t, plan, room: lineRoom(plan?.maxWorkspaces, used) };
  }

  private full(plan: { name: string; maxWorkspaces: number | null } | null) {
    return new ForbiddenException({ code: 'PLAN_LIMIT_REACHED', message: `The ${plan?.name ?? ''} plan allows ${plan?.maxWorkspaces} business line(s). Change the plan or archive one first.` });
  }

  private audit(tx: Tx, tenantId: string, workspaceId: string, action: string, oldValue: unknown, newValue: unknown) {
    return appendAudit(tx, { tenantId, workspaceId, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'workspace', entityId: workspaceId, action, oldValue, newValue });
  }

  list(tenantId: string) {
    return this.db.platform.$transaction(async (tx) => {
      const { plan, room } = await this.org(tx, tenantId);
      const rows = await tx.workspace.findMany({
        where: { tenantId }, orderBy: [{ isArchived: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, template: true, isArchived: true },
      });
      const counts = await tx.lead.groupBy({ by: ['workspaceId'], _count: true, where: { tenantId, workspaceId: { in: rows.map((r) => r.id) } } });
      const byWs = new Map(counts.map((c) => [c.workspaceId, c._count]));
      return { plan: plan?.name ?? null, ...room, lines: rows.map((r) => ({ ...r, leadCount: byWs.get(r.id) ?? 0 })) };
    });
  }

  create(tenantId: string, body: unknown) {
    const input = parse(NewLine, body);
    return this.db.platform.$transaction(async (tx) => {
      const { tenant, plan, room } = await this.org(tx, tenantId);
      if (await workspaceNameTaken(tx, tenant.id, input.name)) throw new ConflictException({ code: 'WORKSPACE_NAME_TAKEN', message: `${tenant.name} already has a business line called “${input.name}”` });
      if (room.full) throw this.full(plan);
      // A ready business line keeps its industry template; a custom name gets none.
      const template = input.template ?? BUSINESS_LINES.find((l) => l.name.toLowerCase() === input.name.toLowerCase())?.template;
      const user = await tx.user.findFirst({ where: { tenantId: tenant.id, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      const ws = await createWorkspace(tx, tenant.id, { name: input.name, template }, user ? { userId: user.id, language: tenant.defaultLanguage === 'hi' ? 'hi' : 'en' } : undefined);
      await this.audit(tx, tenant.id, ws.id, 'workspace.created', null, { name: ws.name, template: ws.template, by: 'platform' });
      return { id: ws.id, name: ws.name };
    });
  }

  update(tenantId: string, workspaceId: string, body: unknown) {
    const input = parse(LinePatch, body);
    return this.db.platform.$transaction(async (tx) => {
      const { tenant, plan, room } = await this.org(tx, tenantId);
      const ws = await tx.workspace.findFirst({ where: { id: parse(Id, workspaceId), tenantId: tenant.id } });
      if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Business line not found' });
      if (input.isArchived === true && !ws.isArchived && room.used <= 1) throw new ForbiddenException({ code: 'LAST_WORKSPACE', message: 'An organization needs at least one active business line' });
      if (input.isArchived === false && ws.isArchived && room.full) throw this.full(plan);
      if (input.name !== undefined && input.name !== ws.name && (await workspaceNameTaken(tx, tenant.id, input.name, ws.id))) {
        throw new ConflictException({ code: 'WORKSPACE_NAME_TAKEN', message: `${tenant.name} already has a business line called “${input.name}”` });
      }
      await tx.workspace.update({ where: { id: ws.id }, data: input });
      const action = input.isArchived === undefined || input.isArchived === ws.isArchived ? 'workspace.updated' : input.isArchived ? 'workspace.archived' : 'workspace.restored';
      await this.audit(tx, tenant.id, ws.id, action, { name: ws.name, isArchived: ws.isArchived }, { ...input, by: 'platform' });
      return { id: ws.id };
    });
  }
}

/** Routes of TenantLinesController (Express). */
export const TenantLinesRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new TenantLinesController(get(DbService)) }, (r, c) => {
  r.get('tenants/:id/workspaces', { console: 'customers.view' }, (req) => c.list(param(req, 'id')));
  r.post('tenants/:id/workspaces', { console: 'customers.manage' }, (req) => c.create(param(req, 'id'), req.body));
  r.patch('tenants/:id/workspaces/:wid', { console: 'customers.manage' }, (req) => c.update(param(req, 'id'), param(req, 'wid'), req.body));
});
