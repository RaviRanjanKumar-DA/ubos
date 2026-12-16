import { BadRequestException, ForbiddenException, NotFoundException } from '../http/exceptions';
import { Logger } from '../common/logger';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import {
  DEPLOY_KINDS, DEPLOY_MODEL, DEPLOY_PARENT, SANDBOX_COPY_LABELS, SANDBOX_LIMITS, diffItems, naturalKey, pickDeploy, remapIds, sandboxSlug, unknownIds,
  type DeployItem, type DeployKind,
} from '@ubos/shared';
import { Prisma, createSandbox, removeSandbox, type Tx } from '@ubos/database';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { rateLimit } from '../common/rate-limit';
import { forgetSandbox } from '../common/sandbox-guard';
import { controller, param, uuid } from '../http/router';

/** One sandbox per organization at a time (each is a full settings copy). */
const MAX_SANDBOXES = 1;
const KIND_ORDER = Object.keys(DEPLOY_KINDS) as DeployKind[];
/** Models a deployed rule may point at; an id of one of these that exists only in the sandbox blocks the deploy. */
const REFERABLE = ['User', 'Team', 'Workspace', 'Pipeline', 'LeadStage', 'LeadField', 'WorkspaceOption', 'Label', 'MessageTemplate', 'CallScript', 'QuickReply', 'LeadForm', 'Package', 'ProcessTemplate', 'CustomAction', 'AutomationFlow', 'AutomationRule'];

type Row = Record<string, unknown> & { id: string };
const model = (tx: Tx, name: string) => (tx as unknown as Record<string, { findMany: (a: unknown) => Promise<Row[]>; create: (a: unknown) => Promise<Row>; updateMany: (a: unknown) => Promise<{ count: number }> }>)[name[0].toLowerCase() + name.slice(1)];

interface Planned extends DeployItem { sandboxId: string; liveId: string | null; parentLive: string | null; blockers: string[] }

const Create = z.object({ sampleLeads: z.number().int().min(0).max(SANDBOX_LIMITS.maxSampleLeads).default(50) }).strict();
const Deploy = z.object({ items: z.array(z.object({ kind: z.enum(KIND_ORDER as [DeployKind, ...DeployKind[]]), key: z.string().min(1).max(80) }).strict()).min(1).max(500) }).strict();

/**
 * Slice 7.3: sandbox — a test copy of the organization's settings (business lines, pipelines, fields, roles,
 * automations, templates, products…) with made-up sample leads. Mail from a sandbox reaches only its own team.
 * Admins compare it with live and deploy chosen changes back (add or change only; nothing in live is deleted).
 */
export class SandboxController {
  constructor(private db: DbService) {}

  /** Anyone signed in: is this organization a sandbox? (for the banner on every page). */
  async info() {
    const t = await this.db.platform.tenant.findUniqueOrThrow({ where: { id: tenantId() }, select: { sandboxOfId: true, sandboxExpiresAt: true } });
    if (!t.sandboxOfId) return { sandbox: null };
    const live = await this.db.platform.tenant.findUnique({ where: { id: t.sandboxOfId }, select: { name: true, slug: true } });
    return { sandbox: { liveName: live?.name ?? '', liveSlug: live?.slug ?? '', expiresAt: t.sandboxExpiresAt } };
  }

  async list() {
    const me = await this.current();
    if (me.sandboxOfId) return { inSandbox: true, sandboxes: [], limits: SANDBOX_LIMITS, copies: SANDBOX_COPY_LABELS };
    const list = await this.db.platform.tenant.findMany({ where: { sandboxOfId: me.id, status: { not: 'cancelled' } }, orderBy: { createdAt: 'desc' }, select: { id: true, slug: true, name: true, createdAt: true, sandboxExpiresAt: true, sandboxCreatedBy: true } });
    const people = new Map((await this.db.tenant((tx) => tx.user.findMany({ where: { id: { in: list.map((s) => s.sandboxCreatedBy!).filter(Boolean) } }, select: { id: true, name: true } }))).map((u) => [u.id, u.name]));
    const counts = await this.db.platform.sandboxOutbox.groupBy({ by: ['tenantId'], where: { tenantId: { in: list.map((s) => s.id) } }, _count: true });
    return {
      inSandbox: false, limits: SANDBOX_LIMITS, copies: SANDBOX_COPY_LABELS, max: MAX_SANDBOXES,
      sandboxes: list.map((s) => ({ id: s.id, slug: s.slug, name: s.name, createdAt: s.createdAt, expiresAt: s.sandboxExpiresAt, createdBy: people.get(s.sandboxCreatedBy ?? '') ?? null, heldMails: counts.find((c) => c.tenantId === s.id)?._count ?? 0 })),
    };
  }

  async create(body: unknown) {
    const { sampleLeads } = parse(Create, body ?? {});
    const me = await this.current();
    if (me.sandboxOfId) throw new ForbiddenException({ code: 'IN_SANDBOX', message: 'A sandbox cannot make its own sandbox. Open the live organization.' });
    rateLimit(`sandbox-create:${me.id}`, 5);
    const open = await this.db.platform.tenant.count({ where: { sandboxOfId: me.id, status: { not: 'cancelled' } } });
    if (open >= MAX_SANDBOXES) throw new BadRequestException({ code: 'SANDBOX_LIMIT', message: 'This organization already has a sandbox. Remove it before making a new one.' });
    let slug = '';
    for (let i = 0; i < 5 && !slug; i++) {
      const s = sandboxSlug(me.slug, randomBytes(3).toString('hex').slice(0, 4));
      if (!(await this.db.platform.tenant.findUnique({ where: { slug: s }, select: { id: true } }))) slug = s;
    }
    if (!slug) throw new BadRequestException({ code: 'SLUG_BUSY', message: 'Please try again' });
    const out = await createSandbox(this.db.platform, { liveId: me.id, userId: auth().userId, slug, sampleLeads });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'sandbox', entityId: out.tenant.id, action: 'sandbox.created', newValue: { slug, sampleLeads: out.samples, copied: out.copied } }));
    return { id: out.tenant.id, slug, expiresAt: out.tenant.sandboxExpiresAt, copied: out.copied, samples: out.samples };
  }

  async remove(id: string) {
    const sb = await this.mine(id);
    await removeSandbox(this.db.platform, sb.id);
    forgetSandbox(sb.id);
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'sandbox', entityId: sb.id, action: 'sandbox.removed', oldValue: { slug: sb.slug } }));
    return { ok: true };
  }

  /** Mail the sandbox kept back instead of sending. */
  async outbox(id: string) {
    const sb = await this.mine(id);
    const rows = await this.db.platform.sandboxOutbox.findMany({ where: { tenantId: sb.id }, orderBy: { at: 'desc' }, take: 200 });
    return { mails: rows.map((r) => ({ id: r.id, channel: r.channel, to: r.to, subject: r.subject, body: r.body, at: r.at })) };
  }

  /** What deploying would add or change in live. */
  async changes(id: string) {
    const sb = await this.mine(id);
    return this.db.platform.$transaction(async (tx) => {
      const plan = await this.plan(tx, sb.id, tenantId());
      const live = await this.liveItems(tx, tenantId());
      const diff = diffItems(live, plan);
      const byKey = new Map(plan.map((p) => [`${p.kind}|${p.key}`, p]));
      return { changes: diff.map((d) => ({ ...d, kindLabel: DEPLOY_KINDS[d.kind], blockers: byKey.get(`${d.kind}|${d.key}`)?.blockers ?? [] })) };
    }, { timeout: 60_000 });
  }

  /** Applies chosen changes to live, in order (stages, fields, choices, labels, then rules that may use them). */
  async deploy(id: string, body: unknown) {
    const { items } = parse(Deploy, body);
    const sb = await this.mine(id);
    rateLimit(`sandbox-deploy:${sb.id}`, 5);
    const liveId = tenantId();
    const wanted = new Set(items.map((i) => `${i.kind}|${i.key}`));
    return this.db.platform.$transaction(async (tx) => {
      const done: { kind: DeployKind; label: string; action: 'add' | 'change' }[] = [];
      const skipped: { kind: DeployKind; label: string; reason: string }[] = [];
      for (const kind of KIND_ORDER) {
        if (!items.some((i) => i.kind === kind)) continue;
        // Planned again per kind: items added just before (e.g. a new stage) now have live ids that rules can use.
        const plan = (await this.plan(tx, sb.id, liveId)).filter((p) => p.kind === kind && wanted.has(`${p.kind}|${p.key}`));
        const live = new Map((await this.liveItems(tx, liveId)).map((l) => [`${l.kind}|${l.key}`, l]));
        for (const p of plan) {
          if (p.blockers.length) { skipped.push({ kind, label: p.label, reason: p.blockers.join('; ') }); continue; }
          const l = live.get(`${kind}|${p.key}`);
          if (l && diffItems([l], [p]).length === 0) continue;
          const m = model(tx, DEPLOY_MODEL[kind]);
          const data = { ...p.data } as Record<string, unknown>;
          for (const [k, v] of Object.entries(data)) if (v === null && (k === 'conditions' || k === 'actions')) data[k] = Prisma.DbNull;
          if (p.liveId) {
            if (kind === 'field') delete data.key; // a field's machine name never changes
            const r = await m.updateMany({ where: { id: p.liveId, tenantId: liveId }, data });
            if (r.count) done.push({ kind, label: p.label, action: 'change' });
          } else {
            const parent = DEPLOY_PARENT[kind];
            const extra: Record<string, unknown> = { tenantId: liveId, [parent]: p.parentLive };
            if (kind === 'rule') extra.createdById = auth().userId;
            const made = await m.create({ data: { ...data, ...extra } });
            await tx.sandboxLink.create({ data: { tenantId: sb.id, model: DEPLOY_MODEL[kind], liveId: made.id, sandboxId: p.sandboxId } });
            done.push({ kind, label: p.label, action: 'add' });
          }
        }
      }
      await this.db.audit(tx, { entity: 'sandbox', entityId: sb.id, action: 'sandbox.deployed', newValue: { done, skipped } });
      return { done, skipped };
    }, { timeout: 60_000 });
  }

  private current() {
    return this.db.platform.tenant.findUniqueOrThrow({ where: { id: tenantId() }, select: { id: true, slug: true, sandboxOfId: true } });
  }

  /** A sandbox of the current (live) organization; anything else is "not found". */
  private async mine(id: string) {
    const sb = await this.db.platform.tenant.findUnique({ where: { id }, select: { id: true, slug: true, sandboxOfId: true, status: true } });
    if (!sb || sb.sandboxOfId !== tenantId() || sb.status === 'cancelled') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Sandbox not found' });
    return sb;
  }

  /** Live rows of every deployable kind, keyed by their own id. */
  private async liveItems(tx: Tx, liveId: string): Promise<DeployItem[]> {
    const out: DeployItem[] = [];
    for (const kind of KIND_ORDER) {
      for (const r of await model(tx, DEPLOY_MODEL[kind]).findMany({ where: { tenantId: liveId } })) out.push({ kind, key: r.id, label: labelOf(kind, r), data: pickDeploy(kind, r) });
    }
    return out;
  }

  /** Sandbox rows turned into live terms: ids swapped back through the copy links, matched to live rows, blockers listed. */
  private async plan(tx: Tx, sandboxId: string, liveId: string): Promise<Planned[]> {
    const links = await tx.sandboxLink.findMany({ where: { tenantId: sandboxId }, select: { liveId: true, sandboxId: true } });
    const toLive = new Map(links.map((l) => [l.sandboxId, l.liveId]));
    const liveRows = new Map<DeployKind, Row[]>();
    for (const kind of KIND_ORDER) liveRows.set(kind, await model(tx, DEPLOY_MODEL[kind]).findMany({ where: { tenantId: liveId } }));
    const liveIds = new Set<string>();
    for (const rows of liveRows.values()) for (const r of rows) liveIds.add(r.id);
    const sbRows = new Map<DeployKind, Row[]>();
    for (const kind of KIND_ORDER) sbRows.set(kind, await model(tx, DEPLOY_MODEL[kind]).findMany({ where: { tenantId: sandboxId } }));
    // Ids that exist only in the sandbox: rows of referable kinds with no live counterpart.
    const sandboxOnly = new Set<string>();
    for (const name of REFERABLE) for (const r of await model(tx, name).findMany({ where: { tenantId: sandboxId }, select: { id: true } } as unknown)) if (!toLive.has(r.id)) sandboxOnly.add(r.id);

    // Parents a deployed item may hang under: only this live organization's business lines and pipelines.
    const liveParents = new Set([
      ...(await tx.workspace.findMany({ where: { tenantId: liveId }, select: { id: true } })).map((w) => w.id),
      ...(await tx.pipeline.findMany({ where: { tenantId: liveId }, select: { id: true } })).map((p) => p.id),
    ]);

    const out: Planned[] = [];
    for (const kind of KIND_ORDER) {
      const parentKey = DEPLOY_PARENT[kind];
      const lRows = liveRows.get(kind)!;
      const byNatural = new Map(lRows.map((r) => [naturalKey(kind, (r[parentKey] as string) ?? null, r), r]));
      const byId = new Map(lRows.map((r) => [r.id, r]));
      for (const r of sbRows.get(kind)!) {
        const blockers: string[] = [];
        const sbParent = (r[parentKey] as string | null) ?? null;
        const parentLive = sbParent ? toLive.get(sbParent) ?? null : null;
        if (sbParent && !parentLive) blockers.push(kind === 'stage' ? 'its pipeline exists only in the sandbox' : 'its business line exists only in the sandbox');
        else if (parentLive && !liveParents.has(parentLive)) blockers.push(kind === 'stage' ? 'its pipeline was removed in live' : 'its business line was removed in live');
        const data = remapIds(pickDeploy(kind, r), toLive);
        const linked = toLive.get(r.id);
        const match = (linked && byId.get(linked)) || byNatural.get(naturalKey(kind, parentLive, data));
        if (match && kind === 'field' && match.type !== data.type) blockers.push(`field type cannot change from ${String(match.type)} to ${String(data.type)}`);
        if (match && kind === 'field') data.key = match.key;
        const missing = [...unknownIds(data, liveIds)].filter((x) => sandboxOnly.has(x));
        if (missing.length) blockers.push(missing.length === 1 ? 'uses an item that exists only in the sandbox: deploy it first or together' : `uses ${missing.length} items that exist only in the sandbox: deploy them first or together`);
        out.push({ kind, key: match ? match.id : `new:${r.id}`, label: labelOf(kind, r), data, sandboxId: r.id, liveId: match ? match.id : null, parentLive, blockers });
      }
    }
    return out;
  }
}

/** Routes of SandboxController (Express). */
export const SandboxRoutes = controller({ prefix: 'api/v1/sandbox', create: (get) => new SandboxController(get(DbService)) }, (r, c) => {
  r.get('info', {}, () => c.info());
  r.get('', { perm: 'org.sandbox.manage', minScope: 'ORGANIZATION' }, () => c.list());
  r.post('', { perm: 'org.sandbox.manage', minScope: 'ORGANIZATION' }, (req) => c.create(req.body));
  r.delete(':id', { perm: 'org.sandbox.manage', minScope: 'ORGANIZATION' }, (req) => c.remove(uuid(param(req, 'id'))));
  r.get(':id/outbox', { perm: 'org.sandbox.manage', minScope: 'ORGANIZATION' }, (req) => c.outbox(uuid(param(req, 'id'))));
  r.get(':id/changes', { perm: 'org.sandbox.manage', minScope: 'ORGANIZATION' }, (req) => c.changes(uuid(param(req, 'id'))));
  r.post(':id/deploy', { perm: 'org.sandbox.manage', minScope: 'ORGANIZATION' }, (req) => c.deploy(uuid(param(req, 'id')), req.body));
});

const labelOf = (kind: DeployKind, r: Row) => String((kind === 'field' ? r.label : kind === 'option' ? `${String(r.kind).replace(/_/g, ' ')}: ${String(r.label)}` : r.name) ?? '').slice(0, 120);

/** Removes sandboxes whose time ran out (hourly). */
export class SandboxSweeper {
  private readonly log = new Logger('Sandbox');
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: DbService) {}
  onModuleInit() {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => { this.sweep().catch((e) => this.log.error(e instanceof Error ? e.message : e)); }, Number(process.env.SANDBOX_SWEEP_MS ?? 3_600_000));
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async sweep() {
    const due = await this.db.platform.tenant.findMany({ where: { sandboxOfId: { not: null }, status: { not: 'cancelled' }, sandboxExpiresAt: { lt: new Date() } }, select: { id: true, slug: true } });
    for (const s of due) {
      await removeSandbox(this.db.platform, s.id);
      forgetSandbox(s.id);
      this.log.log(`Removed expired sandbox ${s.slug}`);
    }
    return due.length;
  }
}
