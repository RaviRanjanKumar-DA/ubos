import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { appendAudit, type Tx } from '@ubos/database';
import { CONSOLE_PERMISSIONS, CONSOLE_ROLES, OWN_CONSOLE_ROLE, cleanConsolePermissions, consoleRoleName, mayHandle, type ConsolePerson } from '@ubos/shared';
import { Mailer } from '../auth/mailer';
import { PASSWORD_COST } from '../auth/password';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { parse } from '../common/errors';
import { rateLimit } from '../common/rate-limit';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../http/exceptions';
import { controller, param, query, uuid } from '../http/router';
import { webBase } from '../modules/connected/providers';
import { PlatformGuard, setupLeft } from './console-guard';
import { checkOwnPassword, firstPassword } from './console-password';

const FIRST_PASSWORD_DAYS = 3;
const Name = z.string().trim().min(2).max(80);
/** A ready-made role's key, or the id of a role the owner made. */
const Role = z.string().trim().min(2).max(40);
const Password = z.string().max(200).optional();
const Person = z.object({ name: Name, role: Role, twoFactorRequired: z.boolean(), currentPassword: Password });
const NewPerson = Person.extend({ email: z.string().trim().toLowerCase().email().max(160) });
const RoleBody = z.object({ name: z.string().trim().min(2).max(60), note: z.string().trim().max(200).nullable().optional(), permissions: z.array(z.enum(CONSOLE_PERMISSIONS as [string, ...string[]])).min(1, 'Choose at least one thing this role may see').max(100), currentPassword: Password });
const People = { include: { ownRole: true } } as const;

/** Who works in the Platform Console, their roles, and what they did. */
export class StaffController {
  constructor(private db: DbService, private mailer: Mailer) {}

  async list() {
    const p = this.db.platform, me = ctx().platformUserId!;
    const [people, roles, seen] = await Promise.all([
      p.platformUser.findMany({ ...People, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
      p.platformRole.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { people: true } } } }),
      p.session.groupBy({ by: ['platformUserId'], where: { platformUserId: { not: null } }, _max: { lastUsedAt: true } }),
    ]);
    const actor = people.find((u) => u.id === me)!;
    const last = new Map(seen.map((s) => [s.platformUserId, s._max.lastUsedAt])), now = new Date();
    return {
      people: people.map((u) => ({
        id: u.id, name: u.name, email: u.email, role: u.roleId ?? u.role, roleName: consoleRoleName(u), isActive: u.isActive, totpEnabled: u.totpEnabled, twoFactorRequired: u.twoFactorRequired,
        setup: setupLeft(u), firstPasswordOver: !!u.tempPasswordUntil && u.tempPasswordUntil < now, locked: !!u.lockedUntil && u.lockedUntil > now, lastSeenAt: last.get(u.id) ?? null,
        isMe: u.id === me, canChange: u.id !== me && mayHandle(actor, u),
      })),
      roles: [
        ...CONSOLE_ROLES.map((r) => ({ id: r.key, name: r.name, note: r.note, permissions: r.permissions, ready: true, people: people.filter((u) => u.role === r.key).length, canGive: mayHandle(actor, { role: r.key }), canChange: false })),
        ...roles.map((r) => { const free = mayHandle(actor, { role: OWN_CONSOLE_ROLE, ownRole: r }); return { id: r.id, name: r.name, note: r.note ?? '', permissions: cleanConsolePermissions(r.permissions), ready: false, people: r._count.people, canGive: free, canChange: free && actor.roleId !== r.id }; }),
      ],
    };
  }

  /** Adds a person with a first password that is shown once, works for 3 days, and must be replaced at the first sign-in. */
  async add(body: unknown) {
    const input = parse(NewPerson, body);
    await this.confirm(input.currentPassword);
    const password = firstPassword(), passwordHash = await bcrypt.hash(password, PASSWORD_COST);
    const made = await this.change(async (tx, actor) => {
      const role = await this.role(tx, actor, input.role);
      if (await tx.platformUser.findUnique({ where: { email: input.email } })) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Someone in this console already has this email' });
      const u = await tx.platformUser.create({ data: { name: input.name, email: input.email, passwordHash, role: role.role, roleId: role.roleId, twoFactorRequired: input.twoFactorRequired, tempPasswordUntil: this.until() } });
      await this.audit(tx, u.id, 'platform.staff_added', null, { name: u.name, email: u.email, role: role.name, twoFactorRequired: u.twoFactorRequired });
      return { id: u.id, by: actor.name, role: role.name };
    });
    // The password never goes by email: whoever adds the person tells them.
    await this.mailer.send(input.email, 'You can now sign in to the UBOS Platform Console', `${made.by} added you to the UBOS Platform Console as ${made.role}.\n\nSign in with this email address at ${webBase()}/console. ${made.by} will give you your first password, which works for ${FIRST_PASSWORD_DAYS} days. You choose your own password when you sign in.`).catch(() => undefined);
    return { id: made.id, password, days: FIRST_PASSWORD_DAYS };
  }

  /** Name, role and whether two-factor is a must. The new role counts from the person's next click. */
  async save(id: string, body: unknown) {
    const input = parse(Person, body);
    await this.confirm(input.currentPassword);
    return this.change(async (tx, actor) => {
      const u = await this.person(tx, actor, id);
      const role = await this.role(tx, actor, input.role);
      await tx.platformUser.update({ where: { id }, data: { name: input.name, role: role.role, roleId: role.roleId, twoFactorRequired: input.twoFactorRequired } });
      await this.audit(tx, id, 'platform.staff_changed', { name: u.name, role: consoleRoleName(u), twoFactorRequired: u.twoFactorRequired }, { name: input.name, role: role.name, twoFactorRequired: input.twoFactorRequired });
      return { ok: true };
    });
  }

  /** Off = signed out everywhere at once and no way back in; the person's history stays. */
  active(id: string, body: unknown) {
    const { isActive } = parse(z.object({ isActive: z.boolean() }), body);
    return this.change(async (tx, actor) => {
      const u = await this.person(tx, actor, id);
      if (u.isActive === isActive) return { ok: true };
      await tx.platformUser.update({ where: { id }, data: { isActive } });
      if (!isActive) await this.endSessions(tx, id, 'staff_off');
      await this.audit(tx, id, isActive ? 'platform.staff_on' : 'platform.staff_off', { isActive: u.isActive }, { name: u.name, isActive });
      return { ok: true };
    });
  }

  /** For a forgotten password or a lost phone: a new first password, and two-factor to be set up again if asked. */
  async reset(id: string, body: unknown) {
    const input = parse(z.object({ twoFactor: z.boolean().default(false), currentPassword: Password }), body);
    await this.confirm(input.currentPassword);
    const password = firstPassword(), passwordHash = await bcrypt.hash(password, PASSWORD_COST);
    return this.change(async (tx, actor) => {
      const u = await this.person(tx, actor, id);
      await tx.platformUser.update({ where: { id }, data: { passwordHash, tempPasswordUntil: this.until(), failedLogins: 0, lockedUntil: null, ...(input.twoFactor ? { totpEnabled: false, totpSecret: null } : {}) } });
      await this.endSessions(tx, id, 'staff_reset');
      await this.audit(tx, id, 'platform.staff_reset', null, { name: u.name, twoFactorCleared: input.twoFactor && u.totpEnabled });
      return { password, days: FIRST_PASSWORD_DAYS };
    });
  }

  signOut(id: string) {
    return this.change(async (tx, actor) => {
      const u = await this.person(tx, actor, id);
      const n = await this.endSessions(tx, id, 'staff_signed_out');
      await this.audit(tx, id, 'platform.staff_signed_out', null, { name: u.name, devices: n });
      return { ok: true, devices: n };
    });
  }

  /** A role of your own: which areas it sees and which it may change. */
  async saveRole(id: string | null, body: unknown) {
    const input = parse(RoleBody, body);
    await this.confirm(input.currentPassword);
    const permissions = cleanConsolePermissions(input.permissions);
    return this.change(async (tx, actor) => {
      const old = id ? await tx.platformRole.findUnique({ where: { id } }) : null;
      if (id && !old) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
      if (id && actor.roleId === id) throw new ForbiddenException({ code: 'OWN_ROLE', message: 'You cannot change the role you have yourself' });
      for (const r of [old?.permissions, permissions]) if (r) this.may(actor, { role: OWN_CONSOLE_ROLE, ownRole: { name: '', permissions: r } });
      const clash = await tx.platformRole.findFirst({ where: { name: { equals: input.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) } });
      if (clash || CONSOLE_ROLES.some((r) => r.name.toLowerCase() === input.name.toLowerCase())) throw new ConflictException({ code: 'NAME_TAKEN', message: 'Another role already has this name' });
      const data = { name: input.name, note: input.note || null, permissions, updatedAt: new Date() };
      const row = id ? await tx.platformRole.update({ where: { id }, data }) : await tx.platformRole.create({ data });
      await this.audit(tx, row.id, id ? 'platform.role_updated' : 'platform.role_created', old && { name: old.name, permissions: old.permissions }, { name: row.name, permissions }, 'platform_role');
      return { id: row.id };
    });
  }

  removeRole(id: string) {
    return this.change(async (tx, actor) => {
      const r = await tx.platformRole.findUnique({ where: { id }, include: { _count: { select: { people: true } } } });
      if (!r) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
      this.may(actor, { role: OWN_CONSOLE_ROLE, ownRole: r });
      if (r._count.people) throw new ConflictException({ code: 'ROLE_IN_USE', message: `${r._count.people} ${r._count.people === 1 ? 'person has' : 'people have'} this role. Give them another role first.` });
      await tx.platformRole.delete({ where: { id } });
      await this.audit(tx, id, 'platform.role_deleted', { name: r.name, permissions: r.permissions }, null, 'platform_role');
      return { ok: true };
    });
  }

  /** What people did in this console, newest first (from the audit log, which nobody can edit). */
  async activity(person: string | undefined) {
    const p = this.db.platform;
    const rows = await p.auditLog.findMany({
      where: { actorType: 'platform_user', createdAt: { gt: new Date(Date.now() - 90 * 86_400_000) }, ...(person ? { actorId: uuid(person) } : {}) },
      orderBy: { id: 'desc' }, take: 100, select: { id: true, actorId: true, action: true, tenantId: true, entity: true, entityId: true, newValue: true, ip: true, createdAt: true },
    });
    const orgIds = rows.map((r) => r.tenantId ?? (r.entity === 'tenant' ? r.entityId : null)).filter((x): x is string => !!x);
    const [people, orgs] = await Promise.all([p.platformUser.findMany({ select: { id: true, name: true } }), p.tenant.findMany({ where: { id: { in: [...new Set(orgIds)] } }, select: { id: true, name: true } })]);
    const who = new Map(people.map((x) => [x.id, x.name])), org = new Map(orgs.map((x) => [x.id, x.name]));
    return rows.map((r) => {
      const v = r.newValue as { name?: unknown } | null;
      return { id: String(r.id), at: r.createdAt, who: (r.actorId && who.get(r.actorId)) || 'Unknown sign-in', action: r.action, about: org.get(r.tenantId ?? r.entityId) ?? (typeof v?.name === 'string' ? v.name.slice(0, 80) : null), ip: r.ip };
    });
  }

  // ── Rules every change goes through ──

  /** One change to people or roles at a time, so two owners cannot switch each other off, and the actor is read inside it. */
  private change<T>(fn: (tx: Tx, actor: Actor) => Promise<T>): Promise<T> {
    return this.db.platform.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-staff'))`;
      const actor = await tx.platformUser.findUnique({ where: { id: ctx().platformUserId }, ...People });
      if (!actor?.isActive) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Your sign-in was switched off' });
      return fn(tx, actor);
    });
  }
  private async confirm(password: string | undefined) {
    rateLimit(`staff:${ctx().platformUserId}`, 30);
    const u = await this.db.platform.platformUser.findUniqueOrThrow({ where: { id: ctx().platformUserId }, select: { passwordHash: true } });
    await checkOwnPassword(this.db, u.passwordHash, password);
  }
  private may(actor: ConsolePerson, target: ConsolePerson) {
    if (!mayHandle(actor, target)) throw new ForbiddenException({ code: 'MORE_THAN_YOURS', message: target.role === 'owner' ? 'Only an owner can add or change an owner' : 'This gives more access than you have yourself' });
  }
  private async person(tx: Tx, actor: Actor, id: string) {
    const u = await tx.platformUser.findUnique({ where: { id }, ...People });
    if (!u) throw new NotFoundException({ code: 'PERSON_NOT_FOUND', message: 'Person not found' });
    if (u.id === actor.id) throw new BadRequestException({ code: 'OWN_ACCOUNT', message: 'You cannot change your own access. Use My profile for your name, password and two-factor.' });
    this.may(actor, u);
    return u;
  }
  private async role(tx: Tx, actor: ConsolePerson, key: string): Promise<{ role: string; roleId: string | null; name: string }> {
    const ready = CONSOLE_ROLES.find((r) => r.key === key);
    if (ready) { this.may(actor, { role: ready.key }); return { role: ready.key, roleId: null, name: ready.name }; }
    const own = /^[0-9a-f-]{36}$/i.test(key) ? await tx.platformRole.findUnique({ where: { id: key } }) : null;
    if (!own) throw new BadRequestException({ code: 'ROLE_NOT_FOUND', message: 'Choose a role' });
    this.may(actor, { role: OWN_CONSOLE_ROLE, ownRole: own });
    return { role: OWN_CONSOLE_ROLE, roleId: own.id, name: own.name };
  }
  private until() { return new Date(Date.now() + FIRST_PASSWORD_DAYS * 86_400_000); }
  private async endSessions(tx: Tx, id: string, reason: string) {
    return (await tx.session.updateMany({ where: { platformUserId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } })).count;
  }
  private audit(tx: Tx, entityId: string, action: string, oldValue: unknown, newValue: unknown, entity = 'platform_user') {
    return appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, oldValue: oldValue as never, newValue: newValue as never });
  }
}
type Actor = ConsolePerson & { id: string; name: string; roleId: string | null };

/** Routes of StaffController (Express). */
export const StaffRoutes = controller({ prefix: 'platform/v1/staff', guards: [PlatformGuard], create: (get) => new StaffController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', { console: 'staff.view' }, () => c.list());
  r.get('activity', { console: 'staff.view' }, (req) => c.activity(query(req, 'person') || undefined));
  r.post('', { console: 'staff.manage' }, (req) => c.add(req.body));
  r.post('roles', { console: 'staff.manage' }, (req) => c.saveRole(null, req.body));
  r.put('roles/:id', { console: 'staff.manage' }, (req) => c.saveRole(uuid(param(req, 'id')), req.body));
  r.delete('roles/:id', { console: 'staff.manage' }, (req) => c.removeRole(uuid(param(req, 'id'))));
  r.patch(':id', { console: 'staff.manage' }, (req) => c.save(uuid(param(req, 'id')), req.body));
  r.post(':id/active', { console: 'staff.manage', status: 200 }, (req) => c.active(uuid(param(req, 'id')), req.body));
  r.post(':id/reset', { console: 'staff.manage', status: 200 }, (req) => c.reset(uuid(param(req, 'id')), req.body));
  r.post(':id/sign-out', { console: 'staff.manage', status: 200 }, (req) => c.signOut(uuid(param(req, 'id'))));
});
