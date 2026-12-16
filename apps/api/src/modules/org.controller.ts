import { ConflictException, NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { DbService } from '../common/db.service';
import { tenantId } from '../common/context';
import { parse } from '../common/errors';
import { controller, param } from '../http/router';

const Name = z.object({ name: z.string().trim().min(2).max(60) });
const NewDepartment = Name.extend({ branchId: z.string().uuid() });
const NewTeam = Name.extend({ departmentId: z.string().uuid(), workspaceId: z.string().uuid().nullable().optional() });
const EditTeam = z.object({ name: z.string().trim().min(2).max(60).optional(), workspaceId: z.string().uuid().nullable().optional() });

/** Branches → Departments → Teams. Used for TEAM / DEPARTMENT / BRANCH data scopes and reporting. */
export class OrgController {
  constructor(private db: DbService) {}

  structure() {
    return this.db.tenant(async (tx) => {
      const branches = await tx.branch.findMany({
        orderBy: { name: 'asc' },
        include: {
          departments: {
            orderBy: { name: 'asc' },
            include: { teams: { orderBy: { name: 'asc' }, include: { _count: { select: { members: true } } } } },
          },
        },
      });
      const unassigned = await tx.user.count({ where: { teamId: null, isActive: true } });
      return {
        unassignedUsers: unassigned,
        branches: branches.map((b) => ({
          id: b.id, name: b.name,
          departments: b.departments.map((d) => ({
            id: d.id, name: d.name,
            teams: d.teams.map((t) => ({ id: t.id, name: t.name, workspaceId: t.workspaceId, members: t._count.members })),
          })),
        })),
      };
    });
  }

  createBranch(body: unknown) {
    const { name } = parse(Name, body);
    return this.db.tenant(async (tx) => {
      const b = await tx.branch.create({ data: { tenantId: tenantId(), name } });
      await this.db.audit(tx, { entity: 'branch', entityId: b.id, action: 'org.branch_created', newValue: { name } });
      return { id: b.id };
    });
  }

  renameBranch(id: string, body: unknown) {
    const { name } = parse(Name, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.branch.findUnique({ where: { id } });
      if (!old) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Branch not found' });
      await tx.branch.update({ where: { id }, data: { name } });
      await this.db.audit(tx, { entity: 'branch', entityId: id, action: 'org.branch_renamed', oldValue: { name: old.name }, newValue: { name } });
      return { id };
    });
  }

  deleteBranch(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await tx.branch.findUnique({ where: { id }, include: { _count: { select: { departments: true } } } });
      if (!b) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Branch not found' });
      if (b._count.departments) throw new ConflictException({ code: 'NOT_EMPTY', message: 'Remove its departments first' });
      await tx.branch.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'branch', entityId: id, action: 'org.branch_deleted', oldValue: { name: b.name } });
      return { ok: true };
    });
  }

  createDepartment(body: unknown) {
    const { name, branchId } = parse(NewDepartment, body);
    return this.db.tenant(async (tx) => {
      if (!(await tx.branch.findUnique({ where: { id: branchId } }))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Branch not found' });
      const d = await tx.department.create({ data: { tenantId: tenantId(), branchId, name } });
      await this.db.audit(tx, { entity: 'department', entityId: d.id, action: 'org.department_created', newValue: { name, branchId } });
      return { id: d.id };
    });
  }

  renameDepartment(id: string, body: unknown) {
    const { name } = parse(Name, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.department.findUnique({ where: { id } });
      if (!old) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Department not found' });
      await tx.department.update({ where: { id }, data: { name } });
      await this.db.audit(tx, { entity: 'department', entityId: id, action: 'org.department_renamed', oldValue: { name: old.name }, newValue: { name } });
      return { id };
    });
  }

  deleteDepartment(id: string) {
    return this.db.tenant(async (tx) => {
      const d = await tx.department.findUnique({ where: { id }, include: { _count: { select: { teams: true } } } });
      if (!d) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Department not found' });
      if (d._count.teams) throw new ConflictException({ code: 'NOT_EMPTY', message: 'Remove its teams first' });
      await tx.department.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'department', entityId: id, action: 'org.department_deleted', oldValue: { name: d.name } });
      return { ok: true };
    });
  }

  createTeam(body: unknown) {
    const { name, departmentId, workspaceId } = parse(NewTeam, body);
    return this.db.tenant(async (tx) => {
      if (!(await tx.department.findUnique({ where: { id: departmentId } }))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Department not found' });
      if (workspaceId && !(await tx.workspace.findUnique({ where: { id: workspaceId } }))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
      const t = await tx.team.create({ data: { tenantId: tenantId(), departmentId, name, workspaceId: workspaceId ?? null } });
      await this.db.audit(tx, { entity: 'team', entityId: t.id, action: 'org.team_created', newValue: { name, departmentId, workspaceId } });
      return { id: t.id };
    });
  }

  editTeam(id: string, body: unknown) {
    const input = parse(EditTeam, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.team.findUnique({ where: { id } });
      if (!old) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team not found' });
      if (input.workspaceId && !(await tx.workspace.findUnique({ where: { id: input.workspaceId } }))) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
      }
      await tx.team.update({ where: { id }, data: input });
      await this.db.audit(tx, { entity: 'team', entityId: id, action: 'org.team_updated', oldValue: { name: old.name, workspaceId: old.workspaceId }, newValue: input });
      return { id };
    });
  }

  deleteTeam(id: string) {
    return this.db.tenant(async (tx) => {
      const t = await tx.team.findUnique({ where: { id }, include: { _count: { select: { members: true } } } });
      if (!t) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team not found' });
      if (t._count.members) throw new ConflictException({ code: 'NOT_EMPTY', message: `Move its ${t._count.members} member(s) to another team first` });
      await tx.team.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'team', entityId: id, action: 'org.team_deleted', oldValue: { name: t.name } });
      return { ok: true };
    });
  }
}

/** Routes of OrgController (Express). */
export const OrgRoutes = controller({ prefix: 'api/v1/org', create: (get) => new OrgController(get(DbService)) }, (r, c) => {
  r.get('structure', { perm: 'org.user.view' }, () => c.structure());
  r.post('branches', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.createBranch(req.body));
  r.patch('branches/:id', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.renameBranch(param(req, 'id'), req.body));
  r.delete('branches/:id', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.deleteBranch(param(req, 'id')));
  r.post('departments', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.createDepartment(req.body));
  r.patch('departments/:id', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.renameDepartment(param(req, 'id'), req.body));
  r.delete('departments/:id', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.deleteDepartment(param(req, 'id')));
  r.post('teams', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.createTeam(req.body));
  r.patch('teams/:id', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.editTeam(param(req, 'id'), req.body));
  r.delete('teams/:id', { perm: 'org.structure.manage', minScope: 'ORGANIZATION' }, (req) => c.deleteTeam(param(req, 'id')));
});
