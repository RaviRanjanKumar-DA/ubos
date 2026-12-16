import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { ADMIN_ROLE, SAFE_FIELD_TYPES, SANDBOX_COPY, SANDBOX_LIMITS, remapIds, samplePerson } from '@ubos/shared';
import type { Tx } from './tenant-context';
import { INTEGRATION_CATALOGUE } from './provision';

/**
 * Slice 7.3: makes and removes sandboxes (test copies of an organization).
 * Both functions need a connection that bypasses row-level security (platform role), because they write
 * into a second organization. Every query names the organization explicitly.
 */

type Model = (typeof Prisma.dmmf.datamodel.models)[number];
type Row = Record<string, unknown>;
const MODELS = new Map<string, Model>(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
const delegate = (tx: Tx, model: string) => (tx as unknown as Record<string, { findMany: (a: unknown) => Promise<Row[]>; createMany: (a: unknown) => Promise<unknown>; update: (a: unknown) => Promise<unknown> }>)[model[0].toLowerCase() + model.slice(1)];

/** Copies per model are capped: settings tables are small, and a runaway copy must not fill the database. */
const MAX_ROWS_PER_MODEL = 5000;

export interface SandboxInput {
  liveId: string;
  /** Live user who asks; stays able to sign in to the sandbox. */
  userId: string;
  slug: string;
  sampleLeads: number;
  days?: number;
}

/** Builds a row for createMany: new id, new tenant, every copied id swapped, nullable Json nulls written as DbNull. */
function cloneRow(m: Model, row: Row, map: Map<string, string>, tenantId: string, deferred: Set<string>) {
  const out: Row = {};
  for (const f of m.fields) {
    if (f.kind === 'object') continue;
    const v = row[f.name];
    if (f.name === 'tenantId') out[f.name] = tenantId;
    else if (f.isId && typeof v === 'string') out[f.name] = map.get(v) ?? v;
    else if (deferred.has(f.name)) out[f.name] = null;
    else if (f.type === 'Json') out[f.name] = v === null || v === undefined ? (f.isRequired ? undefined : Prisma.DbNull) : remapIds(v, map);
    else if (f.type === 'String') out[f.name] = remapIds(v, map);
    else out[f.name] = v;
  }
  return out;
}

/** Foreign keys of a model that point at the same model (filled in after every row exists). */
const selfKeys = (m: Model) => new Set(m.fields.filter((f) => f.kind === 'object' && f.type === m.name && f.relationFromFields?.length).flatMap((f) => f.relationFromFields!));

/**
 * Creates the sandbox organization and copies the live organization's settings into it. Customer data, files,
 * connected accounts, credentials and API keys are not copied. Optional made-up sample leads are added.
 * Only the asking user and organization admins can sign in to the sandbox; other team members are copied inactive.
 */
export async function copyOrganization(tx: Tx, input: SandboxInput) {
  const live = await tx.tenant.findUniqueOrThrow({ where: { id: input.liveId } });
  if (live.sandboxOfId) throw new Error('A sandbox cannot have its own sandbox');
  const expires = new Date(Date.now() + (input.days ?? SANDBOX_LIMITS.days) * 86_400_000);
  const sb = await tx.tenant.create({
    data: {
      name: `${live.name} (Sandbox)`.slice(0, 120), slug: input.slug, status: 'active', industry: live.industry, timezone: live.timezone,
      currency: live.currency, defaultLanguage: live.defaultLanguage, signedUpVia: 'sandbox', sandboxOfId: live.id, sandboxExpiresAt: expires, sandboxCreatedBy: input.userId,
    },
  });

  // 1. Read everything and give each row its new id first, so references in any direction can be swapped.
  const rows = new Map<string, Row[]>();
  const map = new Map<string, string>();
  for (const name of SANDBOX_COPY) {
    const m = MODELS.get(name);
    if (!m) throw new Error(`Unknown model ${name}`);
    const list = await delegate(tx, name).findMany({ where: { tenantId: live.id }, take: MAX_ROWS_PER_MODEL });
    rows.set(name, list);
    const idField = m.fields.find((f) => f.isId);
    if (idField && idField.name !== 'tenantId') for (const r of list) map.set(r[idField.name] as string, randomUUID());
  }

  // Who may sign in: the asking user and holders of the built-in admin role.
  const adminRole = rows.get('Role')!.find((r) => r.name === ADMIN_ROLE)?.id;
  const signIn = new Set<string>([input.userId, ...rows.get('UserRole')!.filter((r) => r.roleId === adminRole).map((r) => r.userId as string)]);

  // 2. Write in parent-first order; self references wait until every row of the model exists.
  const links: { tenantId: string; model: string; liveId: string; sandboxId: string }[] = [];
  for (const name of SANDBOX_COPY) {
    const m = MODELS.get(name)!;
    const self = selfKeys(m);
    const data = rows.get(name)!.map((r) => {
      const c = cloneRow(m, r, map, sb.id, self);
      if (name === 'User') Object.assign(c, { failedLogins: 0, lockedUntil: null, digestEnabled: false, lastDigestAt: null, isActive: !!r.isActive && signIn.has(r.id as string) });
      if (name === 'OrganizationSetting') Object.assign(c, { mcpEnabled: false, extensionEnabled: false });
      if (name === 'LandingPage') Object.assign(c, { isPublished: false, customDomain: null, views: 0, submissions: 0, abActive: false, abStartedAt: null });
      if (name === 'AutomationRule') Object.assign(c, { runCount: 0, lastRunAt: null });
      if (typeof r.id === 'string' && map.has(r.id)) links.push({ tenantId: sb.id, model: name, liveId: r.id, sandboxId: map.get(r.id)! });
      return c;
    });
    if (data.length) await delegate(tx, name).createMany({ data });
    for (const key of self) for (const r of rows.get(name)!) {
      const target = r[key] as string | null;
      if (target && map.has(target)) await delegate(tx, name).update({ where: { id: map.get(r.id as string) }, data: { [key]: map.get(target) } });
    }
  }

  // Role permissions and field rules hang off roles (no organization column of their own).
  const roleIds = rows.get('Role')!.map((r) => r.id as string);
  for (const name of ['RolePermission', 'FieldRule']) {
    const m = MODELS.get(name)!;
    const list = await delegate(tx, name).findMany({ where: { roleId: { in: roleIds } } });
    const data = list.map((r) => {
      const c: Row = {};
      for (const f of m.fields) if (f.kind !== 'object') c[f.name] = f.isId ? randomUUID() : f.name === 'roleId' ? map.get(r.roleId as string) : f.type === 'Json' && r[f.name] === null ? Prisma.DbNull : r[f.name];
      return c;
    });
    if (data.length) await delegate(tx, name).createMany({ data });
  }

  // Same plan and feature switches, ending with the sandbox. No payment reference.
  const sub = await tx.subscription.findFirst({ where: { tenantId: live.id }, orderBy: { currentPeriodEnd: 'desc' } });
  if (sub) await tx.subscription.create({ data: { tenantId: sb.id, planId: sub.planId, period: sub.period, licences: sub.licences, status: 'active', currentPeriodEnd: expires } });
  const overrides = await tx.tenantEntitlement.findMany({ where: { tenantId: live.id } });
  if (overrides.length) await tx.tenantEntitlement.createMany({ data: overrides.map((o) => ({ tenantId: sb.id, featureKey: o.featureKey, enabled: o.enabled })) });
  await tx.integrationConnection.createMany({ data: INTEGRATION_CATALOGUE.map((key) => ({ tenantId: sb.id, key, status: 'inactive' })) });
  if (links.length) await tx.sandboxLink.createMany({ data: links });

  const samples = await addSampleLeads(tx, sb.id, Math.min(Math.max(0, input.sampleLeads | 0), SANDBOX_LIMITS.maxSampleLeads), map.get(input.userId) ?? null);
  return { tenant: sb, copied: Object.fromEntries([...rows].map(([k, v]) => [k, v.length])), samples };
}

/** Made-up leads spread over each business line's first pipeline, with random values only in choice, number, date and tick fields. */
async function addSampleLeads(tx: Tx, tenantId: string, count: number, ownerId: string | null) {
  if (!count) return 0;
  const pipelines = await tx.pipeline.findMany({ where: { tenantId }, orderBy: { position: 'asc' }, include: { stages: { orderBy: { position: 'asc' } } } });
  const firstPerLine = [...new Map(pipelines.filter((p) => p.stages.length).map((p) => [p.workspaceId, p])).values()];
  if (!firstPerLine.length) return 0;
  const fields = await tx.leadField.findMany({ where: { tenantId, isArchived: false } });
  const sources = await tx.workspaceOption.findMany({ where: { tenantId, kind: 'lead_source', isArchived: false } });
  const pick = <T,>(a: T[], i: number) => a[i % a.length];
  for (let i = 0; i < count; i++) {
    const p = firstPerLine[i % firstPerLine.length];
    const person = samplePerson(i);
    const customFields: Record<string, unknown> = {};
    for (const f of fields.filter((x) => x.workspaceId === p.workspaceId && SAFE_FIELD_TYPES.has(x.type))) {
      if (f.options.length) customFields[f.key] = ['multiselect', 'multi_select'].includes(f.type) ? [pick(f.options, i)] : pick(f.options, i * 7 + 3);
      else if (f.type === 'number' || f.type === 'currency') customFields[f.key] = ((i * 37) % 100) * 1000;
      else if (f.type === 'date') customFields[f.key] = new Date(Date.now() + ((i % 60) - 20) * 86_400_000).toISOString().slice(0, 10);
      else if (f.type === 'checkbox' || f.type === 'boolean') customFields[f.key] = i % 2 === 0;
    }
    const customer = await tx.customer.create({ data: { tenantId, code: `C${String(i + 1).padStart(5, '0')}`, name: person.name, mobile: person.mobile, email: person.email } });
    const stage = pick(p.stages, i * 3);
    const lineSources = sources.filter((s) => s.workspaceId === p.workspaceId);
    await tx.lead.create({
      data: {
        tenantId, workspaceId: p.workspaceId, pipelineId: p.id, stageId: stage.id, customerId: customer.id, ownerId,
        source: lineSources.length ? pick(lineSources, i).value : 'manual', customFields: Object.keys(customFields).length ? (customFields as Prisma.InputJsonValue) : Prisma.DbNull,
        createdAt: new Date(Date.now() - (i % 45) * 86_400_000),
      },
    });
  }
  return count;
}

/**
 * Deletes every row of a sandbox (except the append-only audit log) and marks it cancelled.
 * Refuses anything that is not a sandbox. Tables are emptied children-first by retrying in passes;
 * tables without an organization column are emptied through their parent.
 */
export async function purgeOrganization(tx: Tx, sandboxId: string) {
  const t = await tx.tenant.findUnique({ where: { id: sandboxId } });
  if (!t?.sandboxOfId) throw new Error('Only a sandbox can be removed this way');
  const steps: { name: string; sql: string }[] = [];
  const hasTenant = (m: Model) => m.fields.some((f) => f.name === 'tenantId' && f.kind === 'scalar');
  for (const m of MODELS.values()) {
    if (m.name === 'AuditLog' || m.name === 'Tenant') continue;
    if (hasTenant(m)) { steps.push({ name: m.name, sql: `DELETE FROM "${m.name}" WHERE "tenantId" = $1` }); continue; }
    // Child tables: delete rows whose required parent belongs to the sandbox.
    for (const f of m.fields) {
      const parent = f.kind === 'object' && f.relationFromFields?.length === 1 ? MODELS.get(f.type) : undefined;
      if (parent && hasTenant(parent) && parent.name !== 'AuditLog') {
        steps.push({ name: `${m.name}.${f.name}`, sql: `DELETE FROM "${m.name}" WHERE "${f.relationFromFields![0]}" IN (SELECT "${f.relationToFields?.[0] ?? 'id'}" FROM "${parent.name}" WHERE "tenantId" = $1)` });
      }
    }
  }
  let pending = steps;
  for (let pass = 0; pending.length && pass < 30; pass++) {
    const failed: typeof steps = [];
    for (const s of pending) {
      await tx.$executeRawUnsafe('SAVEPOINT purge_step');
      try { await tx.$executeRawUnsafe(s.sql, sandboxId); await tx.$executeRawUnsafe('RELEASE SAVEPOINT purge_step'); }
      catch { await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT purge_step'); failed.push(s); }
    }
    if (failed.length === pending.length) throw new Error(`Could not empty: ${failed.map((f) => f.name).join(', ')}`);
    pending = failed;
  }
  // Apps built inside the sandbox (7.4) go too; a sandbox cannot list an app, so nobody else has them installed.
  await tx.$executeRawUnsafe('DELETE FROM "MarketApp" WHERE "ownerTenantId" = $1', sandboxId);
  await tx.tenant.update({ where: { id: sandboxId }, data: { status: 'cancelled', statusChangedAt: new Date(), sandboxExpiresAt: new Date() } });
}

/** Platform client helper: copy in one transaction (long timeout; settings copies are a few thousand rows). */
export function createSandbox(client: PrismaClient, input: SandboxInput) {
  return client.$transaction((tx) => copyOrganization(tx, input), { timeout: 120_000, maxWait: 10_000 });
}
export function removeSandbox(client: PrismaClient, sandboxId: string) {
  return client.$transaction((tx) => purgeOrganization(tx, sandboxId), { timeout: 120_000, maxWait: 10_000 });
}
