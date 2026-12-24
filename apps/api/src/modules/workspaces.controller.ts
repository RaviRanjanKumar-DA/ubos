import { ConflictException, ForbiddenException } from '../http/exceptions';
import { z } from 'zod';
import { createWorkspace, workspaceNameTaken } from '@ubos/database';
import type { Tx } from '@ubos/database';
import { BUSINESS_LINES, cleanLineName, lineRoom, LINE_NAME_MAX, LINE_NAME_MIN, type PackLanguage } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { controller } from '../http/router';

/** A business line name: spaces squeezed, 2–60 characters. */
export const LineName = z.string().transform(cleanLineName).pipe(z.string().min(LINE_NAME_MIN).max(LINE_NAME_MAX));

const CreateWorkspace = z.object({
  name: LineName,
  template: z.string().max(40).optional(),
  pipelines: z.array(z.object({ name: z.string().trim().min(2).max(60) })).max(10).optional(),
});

export class WorkspacesController {
  constructor(private db: DbService) {}

  list() {
    const a = auth();
    // Organization admins also see archived workspaces so they can restore them.
    const orgAdmin = a.permissions['org.workspace.manage'] === 'ORGANIZATION';
    return this.db.tenant(async (tx) => {
      const workspaces = await tx.workspace.findMany({
        where: orgAdmin ? {} : { id: { in: a.accessibleWorkspaceIds }, isArchived: false },
        orderBy: [{ isArchived: 'asc' }, { name: 'asc' }],
        include: { pipelines: { orderBy: { position: 'asc' }, include: { stages: { orderBy: { position: 'asc' } } } } },
      });
      const counts = await tx.lead.groupBy({ by: ['workspaceId'], _count: true, where: { workspaceId: { in: workspaces.map((w) => w.id) } } });
      const byWs = new Map(counts.map((c) => [c.workspaceId, c._count]));
      return workspaces.map((w) => ({ ...w, leadCount: byWs.get(w.id) ?? 0 }));
    });
  }

  /** How many business lines are in use against the plan's limit (for the Business lines page). */
  room() {
    return this.db.tenant(async (tx) => {
      const { plan, used } = await planUsage(tx);
      return { plan: plan?.name ?? null, ...lineRoom(plan?.maxWorkspaces, used) };
    });
  }

  /** Creates a business line. Needs organization-wide manage permission and room in the plan. */
  async create(body: unknown) {
    const input = parse(CreateWorkspace, body);
    const language = await orgLanguage(this.db);
    return this.db.tenant(async (tx) => {
      await assertLineNameFree(tx, input.name);
      await assertLineRoom(tx);
      // A ready business line keeps its industry template; a custom name gets none.
      const template = input.template ?? BUSINESS_LINES.find((l) => l.name.toLowerCase() === input.name.toLowerCase())?.template;
      const ws = await createWorkspace(tx, tenantId(), { ...input, template }, { userId: auth().userId, language });
      await this.db.audit(tx, { entity: 'workspace', entityId: ws.id, action: 'workspace.created', newValue: input });
      return ws;
    });
  }
}

/** The language ready texts are written in: the organization's own when there are texts in it, or English. */
export const orgLanguage = async (db: DbService) => ((await db.platform.tenant.findUnique({ where: { id: tenantId() }, select: { defaultLanguage: true } }))?.defaultLanguage === 'hi' ? 'hi' : 'en') as PackLanguage;

/** The organization's current plan and how many active business lines it has (inside a tenant transaction). */
async function planUsage(tx: Tx) {
  const sub = await tx.subscription.findFirst({ include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' } });
  const used = await tx.workspace.count({ where: { isArchived: false } });
  return { plan: sub?.plan ?? null, used };
}

/** Stops adding or restoring a business line when the plan's limit is already used. */
export async function assertLineRoom(tx: Tx) {
  const { plan, used } = await planUsage(tx);
  if (lineRoom(plan?.maxWorkspaces, used).full) {
    throw new ForbiddenException({
      code: 'PLAN_LIMIT_REACHED',
      message: `Your ${plan!.name} plan allows ${plan!.maxWorkspaces} business line(s). Archive one or upgrade the plan to add more.`,
    });
  }
}

/** Two business lines of one organization cannot share a name (case ignored, archived ones count too). */
export async function assertLineNameFree(tx: Tx, name: string, exceptId?: string) {
  if (await workspaceNameTaken(tx, tenantId(), name, exceptId)) {
    throw new ConflictException({ code: 'WORKSPACE_NAME_TAKEN', message: `A business line called “${name}” already exists` });
  }
}

/** Routes of WorkspacesController (Express). */
export const WorkspacesRoutes = controller({ prefix: 'api/v1/workspaces', create: (get) => new WorkspacesController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'org.workspace.view' }, () => c.list());
  r.get('room', { perm: 'org.workspace.view' }, () => c.room());
  r.post('', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION' }, (req) => c.create(req.body));
});
