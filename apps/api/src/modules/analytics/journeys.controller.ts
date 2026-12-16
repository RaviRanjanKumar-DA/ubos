import { BadRequestException, ForbiddenException } from '../../http/exceptions';
import { z } from 'zod';
import { channelLabel, journeyReport, segmentLeads, type JourneyLead, type JourneyOptions, type JourneyStage } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { addToList } from '../../common/lead-lists';
import { controller, query } from '../../http/router';

const MAX_LEADS = 20_000;
const CHUNK = 5_000;
const Filters = z.object({
  pipelineId: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  channel: z.string().regex(/^[a-z0-9_]{1,40}$/).optional(),
  ownerId: z.string().uuid().optional(),
  stuckDays: z.coerce.number().int().min(1).max(365).default(14),
}).strict();
const Segment = Filters.extend({
  stageId: z.string().uuid(),
  kind: z.enum(['stuck', 'lost', 'open']),
  name: z.string().trim().min(2).max(100),
}).strict();
const TOUCH_LABELS: Record<string, string> = { call: 'Connected call', email_open: 'Opened an email', email_click: 'Clicked an email', web_visit: 'Website visit' };

/**
 * Journey analytics (7.8): paths leads take through a pipeline, time between steps, time in each stage, where they
 * drop, time to win, weekly cohorts and touchpoint paths. Everything stays inside the viewer's "View dashboards"
 * scope; only counts and times leave the server (no names or contact details), except a lead list made on purpose.
 */
export class JourneysController {
  constructor(private db: DbService) {}

  /** Business lines in view: the chosen one, or (organization view) every one the person can open. */
  private lines() { const a = auth(); return a.workspaceId ? [a.workspaceId] : a.accessibleWorkspaceIds; }

  options() {
    return this.db.tenant(async (tx) => {
      const ws = this.lines();
      const pipelines = await tx.pipeline.findMany({ where: { workspaceId: { in: ws } }, select: { id: true, name: true, workspace: { select: { id: true, name: true } } }, orderBy: { name: 'asc' } });
      const channels = await tx.leadTouch.groupBy({ by: ['channel'], where: { workspaceId: { in: ws }, kind: 'created' }, _count: true });
      const owners = await tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 500 });
      return {
        pipelines: pipelines.map((p) => ({ value: p.id, label: `${p.workspace.name} · ${p.name}`, workspaceId: p.workspace.id })),
        channels: channels.sort((a, b) => b._count - a._count).map((c) => ({ value: c.channel, label: channelLabel(c.channel) })),
        owners: owners.map((o) => ({ value: o.id, label: o.name })),
      };
    });
  }

  report(q: unknown) {
    const f = parse(Filters, q);
    return this.db.tenant(async (tx) => {
      const { leads, stages, pipeline, truncated, opts, range } = await this.load(tx, f, true);
      const report = journeyReport(leads, stages, opts);
      const name = new Map(stages.map((s) => [s.id, s.name]));
      const channelNames = Object.fromEntries([...new Set(leads.flatMap((l) => (l.touches ?? []).map((t) => t.kind)))].map((k) => [k, TOUCH_LABELS[k] ?? channelLabel(k.replace(/^ch:/, ''))]));
      return { pipeline, range, truncated, stuckDays: f.stuckDays, stages: stages.map((s) => ({ ...s })), stageNames: Object.fromEntries(name), touchNames: channelNames, ...report };
    }, { timeoutMs: 30_000 });
  }

  /** Makes a static lead list from one drop-off group (stuck in / lost from / still open at a stage). */
  segmentList(body: unknown) {
    const input = parse(Segment, body);
    return this.db.tenant(async (tx) => {
      const { leads, stages, pipeline, opts } = await this.load(tx, input, false);
      if (!stages.some((s) => s.id === input.stageId)) throw new BadRequestException({ code: 'STAGE_NOT_IN_PIPELINE', message: 'That stage is not in this pipeline' });
      const ids = segmentLeads(leads, stages, input.stageId, input.kind, opts);
      if (!ids.length) throw new BadRequestException({ code: 'EMPTY', message: 'No leads in that group' });
      // Only leads the person may also put on lists (their list scope can be narrower than their dashboard scope).
      const allowed = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.list.manage'), { id: { in: ids.slice(0, MAX_LEADS) } }, { workspaceId: pipeline.workspaceId }] }, select: { id: true } });
      const list = await tx.leadList.create({ data: { tenantId: tenantId(), workspaceId: pipeline.workspaceId, name: input.name, description: `From journey analytics: ${input.kind} at a stage`, kind: 'static', ownerId: auth().userId } });
      const added = await addToList(tx, list, allowed.map((l) => l.id), auth().userId, 'journey');
      await this.db.audit(tx, { workspaceId: pipeline.workspaceId, entity: 'lead_list', entityId: list.id, action: 'lead_list.created', newValue: { name: list.name, kind: 'static', from: 'journeys', stageId: input.stageId, group: input.kind, added } });
      return { id: list.id, added, leftOut: ids.length - allowed.length };
    }, { timeoutMs: 30_000 });
  }

  private async load(tx: Tx, f: z.infer<typeof Filters>, withTouches: boolean) {
    const ws = this.lines();
    const now = Date.now();
    const to = f.to ?? new Date(now);
    const from = f.from ?? new Date(to.getTime() - 90 * 86_400_000);
    if (from >= to) throw new BadRequestException({ code: 'BAD_RANGE', message: 'The start must be before the end' });
    if (to.getTime() - from.getTime() > 731 * 86_400_000) throw new BadRequestException({ code: 'BAD_RANGE', message: 'Choose at most two years' });
    // The pipeline: the one asked for (must be in a business line the person can open), else the busiest one.
    let pipelineId = f.pipelineId;
    if (!pipelineId) {
      const top = await tx.lead.groupBy({ by: ['pipelineId'], where: { workspaceId: { in: ws }, createdAt: { gte: from, lt: to } }, _count: true, orderBy: { _count: { pipelineId: 'desc' } }, take: 1 });
      pipelineId = top[0]?.pipelineId ?? (await tx.pipeline.findFirst({ where: { workspaceId: { in: ws } }, select: { id: true } }))?.id;
      if (!pipelineId) throw new BadRequestException({ code: 'NO_PIPELINE', message: 'No pipeline to show' });
    }
    const pipeline = await tx.pipeline.findUnique({ where: { id: pipelineId }, select: { id: true, name: true, workspaceId: true } });
    if (!pipeline || !ws.includes(pipeline.workspaceId)) throw new ForbiddenException({ code: 'WORKSPACE_FORBIDDEN', message: 'No access to this pipeline' });
    const stages: (JourneyStage & { color: string | null })[] = await tx.leadStage.findMany({ where: { pipelineId }, select: { id: true, name: true, position: true, isWon: true, isLost: true, color: true }, orderBy: { position: 'asc' } });
    const where: Prisma.LeadWhereInput = {
      AND: [
        await scopeFilter(tx, 'dashboard.view'),
        { pipelineId, createdAt: { gte: from, lt: to } },
        f.ownerId ? { ownerId: f.ownerId } : {},
        f.channel ? { id: { in: (await tx.leadTouch.findMany({ where: { workspaceId: pipeline.workspaceId, kind: 'created', channel: f.channel, at: { gte: from } }, select: { leadId: true }, take: MAX_LEADS * 2 })).map((t) => t.leadId) } } : {},
      ],
    };
    const rows = await tx.lead.findMany({ where, select: { id: true, createdAt: true, stageId: true, lostReason: true, lastActivityAt: true, updatedAt: true, customerId: true }, orderBy: { createdAt: 'desc' }, take: MAX_LEADS + 1 });
    const truncated = rows.length > MAX_LEADS;
    const lr = rows.slice(0, MAX_LEADS);
    const ids = lr.map((l) => l.id);
    const moves = new Map<string, { from: string | null; to: string; at: number }[]>();
    const touches = new Map<string, { kind: string; at: number }[]>();
    const push = <T>(m: Map<string, T[]>, k: string, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      const acts = await tx.leadActivity.findMany({ where: { leadId: { in: part }, OR: [{ type: 'stage' }, ...(withTouches ? [{ type: 'call', connected: true }] : [])] }, select: { leadId: true, type: true, data: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
      for (const a of acts) {
        if (a.type === 'stage') { const d = (a.data ?? {}) as { from?: string; to?: string }; if (d.to) push(moves, a.leadId, { from: d.from ?? null, to: d.to, at: a.createdAt.getTime() }); }
        else push(touches, a.leadId, { kind: 'call', at: a.createdAt.getTime() });
      }
      if (!withTouches) continue;
      for (const t of await tx.leadTouch.findMany({ where: { leadId: { in: part } }, select: { leadId: true, channel: true, at: true } })) push(touches, t.leadId, { kind: `ch:${t.channel}`, at: t.at.getTime() });
      for (const r of await tx.emailRecipient.findMany({ where: { leadId: { in: part }, OR: [{ openedAt: { not: null } }, { clickedAt: { not: null } }] }, select: { leadId: true, openedAt: true, clickedAt: true } })) {
        if (r.openedAt) push(touches, r.leadId, { kind: 'email_open', at: r.openedAt.getTime() });
        if (r.clickedAt) push(touches, r.leadId, { kind: 'email_click', at: r.clickedAt.getTime() });
      }
      const visitors = await tx.visitor.findMany({ where: { leadId: { in: part } }, select: { id: true, leadId: true } });
      if (visitors.length) {
        const vLead = new Map(visitors.map((v) => [v.id, v.leadId!]));
        // One touch per visit (first page view of each visit).
        const views = await tx.pageView.findMany({ where: { visitorId: { in: visitors.map((v) => v.id) } }, select: { visitorId: true, visitNo: true, at: true }, orderBy: { at: 'asc' }, take: 50_000 });
        const seen = new Set<string>();
        for (const v of views) { const k = `${v.visitorId}:${v.visitNo}`; if (!seen.has(k)) { seen.add(k); push(touches, vLead.get(v.visitorId)!, { kind: 'web_visit', at: v.at.getTime() }); } }
      }
    }
    const stageIds = new Set(stages.map((s) => s.id));
    const leads: JourneyLead[] = lr.map((l) => {
      const m = (moves.get(l.id) ?? []).filter((x) => stageIds.has(x.to));
      const first = m[0]?.from && stageIds.has(m[0].from) ? m[0].from : m.length ? stages[0]?.id ?? l.stageId : l.stageId;
      const lastMove = m.length ? m[m.length - 1].at : 0;
      return { id: l.id, createdAt: l.createdAt.getTime(), firstStageId: first, currentStageId: l.stageId, moves: m.map((x) => ({ to: x.to, at: x.at })), lastActivityAt: Math.max(l.lastActivityAt?.getTime() ?? 0, lastMove, l.createdAt.getTime()), lostReason: l.lostReason, touches: touches.get(l.id) };
    });
    const tz = (await tx.tenant.findUnique({ where: { id: tenantId() }, select: { timezone: true } }))?.timezone ?? 'Asia/Kolkata';
    const opts: JourneyOptions = { now, stuckDays: f.stuckDays, tz };
    return { leads, stages, pipeline, truncated, opts, range: { from, to } };
  }
}

/** Routes of JourneysController (Express). */
export const JourneysRoutes = controller({ prefix: 'api/v1/journeys', perm: 'dashboard.view', create: (get) => new JourneysController(get(DbService)) }, (r, c) => {
  r.get('options', {}, () => c.options());
  r.get('', {}, (req) => c.report(query(req)));
  r.post('segment-list', { perm: 'crm.list.manage', status: 201 }, (req) => c.segmentList(req.body));
});
