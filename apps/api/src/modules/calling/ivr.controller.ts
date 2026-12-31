import { BadRequestException, NotFoundException } from '../../http/exceptions';
import type { Request } from 'express';
import { z } from 'zod';
import { isOpen, ivrProblem, normalizeMobile, pickAgents, QUEUE_STRATEGIES, type IvrHours, type IvrOption, type QueueStrategy } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { assignmentAvailability, eligibleOwners } from '../../common/lead-ops';
import { randomToken } from '../../auth/crypto';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { apiBase } from '../connected/providers';
import { stickyCaller } from '../../common/campaign-access';
import { controller, param, query } from '../../http/router';

const Hours = z.object({ day: z.number().int().min(0).max(6), open: z.string(), close: z.string() });
const Option = z.object({ digit: z.string().max(1), label: z.string().trim().max(60), action: z.enum(['queue', 'person', 'voicemail']), workspaceId: z.string().uuid().nullable().optional(), userId: z.string().uuid().nullable().optional() });
const Body_ = z.object({
  name: z.string().trim().min(2).max(80), number: z.string().trim().min(5).max(20), provider: z.enum(['callerdesk', 'exotel', 'knowlarity', 'other']).default('callerdesk'),
  workspaceId: z.string().uuid(), greeting: z.string().trim().max(500).nullable().optional(), afterHoursText: z.string().trim().max(500).nullable().optional(),
  hours: z.array(Hours).max(28).default([]), holidays: z.array(z.string()).max(60).default([]), menu: z.array(Option).max(10).default([]),
  strategy: z.enum(Object.keys(QUEUE_STRATEGIES) as [QueueStrategy, ...QueueStrategy[]]).default('owner_first'), ringSeconds: z.number().int().min(10).max(120).default(25),
  afterHoursAction: z.enum(['voicemail', 'hangup']).default('voicemail'), isActive: z.boolean().default(true),
});
const routeUrl = (slug: string, token: string) => `${apiBase()}/ivr/v1/${slug}/${token}`;

/** IVR numbers (hours, holidays, menu, queue) and the IVR report. */
export class IvrController {
  constructor(private db: DbService) {}

  list() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.ivrNumber.findMany({ where: { isArchived: false, workspaceId: { in: auth().workspaceId ? [auth().workspaceId!] : auth().accessibleWorkspaceIds } }, orderBy: { createdAt: 'asc' } });
      const people = await tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true, mobile: true }, orderBy: { name: 'asc' } });
      return {
        numbers: rows.map((r) => ({ ...r, routingUrl: routeUrl(ctx().tenant!.slug, r.routingToken), exotelUrl: `${routeUrl(ctx().tenant!.slug, r.routingToken)}?format=exotel` })),
        people: people.map((p) => ({ value: p.id, label: p.name, hasMobile: !!p.mobile })), strategies: Object.entries(QUEUE_STRATEGIES).map(([value, label]) => ({ value, label })),
      };
    });
  }

  create(body: unknown) {
    const input = this.check(parse(Body_, body));
    return this.db.tenant(async (tx) => {
      await this.assertTargets(tx, input);
      const r = await tx.ivrNumber.create({ data: { ...input, hours: input.hours as unknown as Prisma.InputJsonValue, menu: input.menu as unknown as Prisma.InputJsonValue, tenantId: tenantId(), routingToken: randomToken(18).replace(/[^A-Za-z0-9]/g, 'x'), createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: input.workspaceId, entity: 'ivr', entityId: r.id, action: 'ivr.created', newValue: { name: r.name, number: r.number } });
      return { ...r, routingUrl: routeUrl(ctx().tenant!.slug, r.routingToken) };
    });
  }

  update(id: string, body: unknown) {
    const input = parse(Body_, body);
    return this.db.tenant(async (tx) => {
      await this.find(tx, id);
      this.check(input);
      await this.assertTargets(tx, input);
      const r = await tx.ivrNumber.update({ where: { id }, data: { ...input, hours: input.hours as unknown as Prisma.InputJsonValue, menu: input.menu as unknown as Prisma.InputJsonValue } });
      await this.db.audit(tx, { workspaceId: input.workspaceId, entity: 'ivr', entityId: id, action: 'ivr.changed', newValue: { name: r.name, menu: input.menu.length, hours: input.hours.length } });
      return r;
    });
  }

  /** Archived, never deleted; its routing address stops working. */
  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      await tx.ivrNumber.update({ where: { id }, data: { isArchived: true, isActive: false } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'ivr', entityId: id, action: 'ivr.archived', newValue: { name: r.name } });
      return { ok: true };
    });
  }

  /** Calls per number and menu option, after-hours calls, voicemails and missed calls in a period. */
  report(daysQ?: string) {
    const days = Math.min(365, Math.max(1, Number(daysQ) || 30));
    const since = new Date(Date.now() - days * 86_400_000);
    return this.db.tenant(async (tx) => {
      const ivrs = await tx.ivrNumber.findMany({ where: { workspaceId: { in: auth().workspaceId ? [auth().workspaceId!] : auth().accessibleWorkspaceIds } }, select: { id: true, name: true, workspaceId: true, isArchived: true }, orderBy: [{ isArchived: 'asc' }, { createdAt: 'asc' }] });
      const events = await tx.ivrEvent.findMany({ where: { ivrId: { in: ivrs.map((i) => i.id) }, at: { gte: since }, action: { not: 'menu' } }, select: { ivrId: true, option: true, action: true, afterHours: true } });
      const wsIds = [...new Set(ivrs.map((i) => i.workspaceId))];
      const [inbound, missed, voicemails] = await Promise.all([
        tx.call.count({ where: { workspaceId: { in: wsIds }, channel: 'cloud', direction: 'inbound', startedAt: { gte: since } } }),
        tx.call.count({ where: { workspaceId: { in: wsIds }, channel: 'cloud', direction: 'inbound', answered: false, startedAt: { gte: since } } }),
        tx.call.count({ where: { workspaceId: { in: wsIds }, isVoicemail: true, startedAt: { gte: since } } }),
      ]);
      return {
        days, inbound, missed, voicemails, answeredRate: inbound ? Math.round(((inbound - missed) / inbound) * 100) : null,
        numbers: ivrs.map((i) => {
          const ev = events.filter((e) => e.ivrId === i.id);
          const byOption = new Map<string, number>();
          for (const e of ev) byOption.set(e.option ?? (e.afterHours ? 'After hours' : 'Straight to the team'), (byOption.get(e.option ?? (e.afterHours ? 'After hours' : 'Straight to the team')) ?? 0) + 1);
          return { id: i.id, name: i.isArchived ? `${i.name} (archived)` : i.name, calls: ev.length, afterHours: ev.filter((e) => e.afterHours).length, toVoicemail: ev.filter((e) => e.action === 'voicemail').length, byOption: [...byOption].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count) };
        }),
      };
    });
  }

  private check<T extends { hours: IvrHours[]; holidays: string[]; menu: IvrOption[]; workspaceId: string }>(input: T) {
    const problem = ivrProblem(input);
    if (problem) throw new BadRequestException({ code: 'INVALID_IVR', message: problem });
    if (!auth().accessibleWorkspaceIds.includes(input.workspaceId)) throw new BadRequestException({ code: 'WORKSPACE_FORBIDDEN', message: 'No access to this business line' });
    return input;
  }

  private async assertTargets(tx: Tx, input: { menu: IvrOption[] }) {
    for (const o of input.menu) {
      if (o.workspaceId && !auth().accessibleWorkspaceIds.includes(o.workspaceId)) throw new BadRequestException({ code: 'INVALID_IVR', message: `Key ${o.digit}: no access to that business line` });
      if (o.userId) {
        const u = await tx.user.findFirst({ where: { id: o.userId, isActive: true }, select: { mobile: true } });
        if (!u) throw new BadRequestException({ code: 'INVALID_IVR', message: `Key ${o.digit}: choose an active person` });
        if (!u.mobile) throw new BadRequestException({ code: 'INVALID_IVR', message: `Key ${o.digit}: that person has no mobile number in their profile` });
      }
    }
  }

  private async find(tx: Tx, id: string) {
    const r = await tx.ivrNumber.findUnique({ where: { id } });
    if (!r || r.isArchived || !auth().accessibleWorkspaceIds.includes(r.workspaceId)) throw new NotFoundException({ code: 'IVR_NOT_FOUND', message: 'IVR number not found' });
    return r;
  }
}

/** Routes of IvrController (Express). */
export const IvrRoutes = controller({ prefix: 'api/v1', feature: 'module.telephony', create: (get) => new IvrController(get(DbService)) }, (r, c) => {
  r.get('ivr', { perm: 'crm.routing.manage' }, () => c.list());
  r.post('ivr', { perm: 'crm.routing.manage' }, (req) => c.create(req.body));
  r.patch('ivr/:id', { perm: 'crm.routing.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.post('ivr/:id/archive', { perm: 'crm.routing.manage', status: 200 }, (req) => c.archive(param(req, 'id')));
  r.get('ivr/report', { perm: 'crm.routing.manage' }, (req) => c.report(query(req, 'days')));
});

/**
 * The address a telephony provider calls for each incoming call (GET or POST, with the caller number, the key pressed
 * and the call id in the query or body). Answers what to do: play the menu, connect to these numbers, take a voicemail,
 * or hang up. ?format=exotel answers in the shape Exotel's Connect applet expects.
 */
export class IvrRoutingController {
  constructor(private db: DbService) {}

  get(org: string, token: string, q: Record<string, string>) { return this.route(org, token, q); }

  post(org: string, token: string, q: Record<string, string>, req: Request) { return this.route(org, token, { ...q, ...((req.body ?? {}) as Record<string, string>) }); }

  private route(org: string, token: string, raw: Record<string, string>) {
    const val = (...keys: string[]) => { for (const k of keys) { const hit = Object.keys(raw).find((x) => x.toLowerCase() === k.toLowerCase()); if (hit && raw[hit]) return String(raw[hit]).trim(); } return null; };
    const caller = val('From', 'CallFrom', 'caller', 'caller_id', 'customer_number', 'caller_number');
    const digits = (val('digits', 'Digits', 'dtmf', 'key') ?? '').replace(/[^0-9]/g, '').slice(0, 1) || null;
    const callSid = val('CallSid', 'call_id', 'callid', 'uuid', 'call_uuid');
    const exotel = val('format') === 'exotel';
    return asTenantWith('module.telephony', this.db, org, async (t) => {
      rateLimit(`ivr:${t.id}:${token}`, 600);
      const out = await this.db.tenant(async (tx) => {
        const ivr = await tx.ivrNumber.findUnique({ where: { routingToken: token } });
        if (!ivr || ivr.isArchived || !ivr.isActive) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
        const menu = (ivr.menu as unknown as IvrOption[]) ?? [];
        const log = (action: string, extra: Partial<{ option: string; afterHours: boolean; targetIds: string[]; leadId: string | null }> = {}) =>
          tx.ivrEvent.create({ data: { tenantId: t.id, ivrId: ivr.id, callSid, caller, digits, action, option: extra.option ?? null, afterHours: !!extra.afterHours, targetIds: extra.targetIds ?? [], leadId: extra.leadId ?? null } });
        if (!isOpen(ivr.hours as unknown as IvrHours[], ivr.holidays)) {
          await log(ivr.afterHoursAction, { afterHours: true });
          return { action: ivr.afterHoursAction, say: ivr.afterHoursText ?? 'We are closed right now. Please leave a message after the tone and we will call you back.', record: ivr.afterHoursAction === 'voicemail' };
        }
        if (menu.length && !digits) {
          await log('menu');
          return { action: 'menu', say: ivr.greeting ?? `Thank you for calling ${t.name}.`, options: menu.map((o) => ({ digit: o.digit, label: o.label })) };
        }
        const chosen = digits ? menu.find((o) => o.digit === digits) : null;
        if (menu.length && !chosen) {
          await log('menu', { option: 'Wrong key' });
          return { action: 'menu', say: 'Sorry, that is not an option.', options: menu.map((o) => ({ digit: o.digit, label: o.label })) };
        }
        if (chosen?.action === 'voicemail') { await log('voicemail', { option: chosen.label }); return { action: 'voicemail', say: 'Please leave a message after the tone.', record: true }; }
        // Who rings: a named person, or the business line's team (the caller's lead owner first when the strategy says so).
        const phone = caller ? normalizeMobile(caller) : null;
        const lead = phone ? await tx.lead.findFirst({ where: { deletedAt: null, customer: { mergedIntoId: null, OR: [{ mobile: phone }, { alternateMobiles: { has: phone } }] } }, orderBy: { updatedAt: 'desc' }, select: { id: true, ownerId: true, workspaceId: true, customerId: true } }) : null;
        let order: string[];
        if (chosen?.action === 'person' && chosen.userId) order = [chosen.userId];
        else {
          const ws = chosen?.workspaceId ?? ivr.workspaceId;
          const team = (await eligibleOwners(tx, ws)).map((u) => u.id);
          const avail = await assignmentAvailability(tx);
          const free = (id: string) => team.includes(id) && !avail.paused.has(id) && !avail.cover.has(id);
          // The customer's own caller on a sticky campaign rings first, then the lead's owner.
          const sticky = lead ? await stickyCaller(tx, ws, { id: lead.customerId }) : null;
          const owner = sticky && free(sticky) ? sticky : lead && lead.workspaceId === ws ? lead.ownerId : null;
          const pick = pickAgents(ivr.strategy as QueueStrategy, team, free, owner, ivr.cursor);
          order = pick.order;
          if (pick.cursor !== ivr.cursor) await tx.ivrNumber.update({ where: { id: ivr.id }, data: { cursor: pick.cursor } });
        }
        const users = await tx.user.findMany({ where: { id: { in: order }, isActive: true, mobile: { not: null } }, select: { id: true, mobile: true } });
        const numbers = order.map((id) => users.find((u) => u.id === id)?.mobile).filter(Boolean) as string[];
        if (!numbers.length) {
          await log('voicemail', { option: chosen?.label, leadId: lead?.id ?? null });
          return { action: 'voicemail', say: 'Everyone is busy right now. Please leave a message after the tone and we will call you back.', record: true };
        }
        const targets = ivr.strategy === 'ring_all' || chosen?.action === 'person' ? numbers : numbers.slice(0, 3);
        await log('connect', { option: chosen?.label, targetIds: order.slice(0, targets.length), leadId: lead?.id ?? null });
        return { action: 'connect', say: null, numbers: targets, ringAll: ivr.strategy === 'ring_all', ringSeconds: ivr.ringSeconds, record: true, thenVoicemail: true };
      });
      if (!exotel) return out;
      // Exotel's Connect applet (dynamic URL) shape.
      if (out.action !== 'connect') return { fetch_after_attempt: false, destination: { numbers: [] }, ...('say' in out && out.say ? { say: out.say } : {}) };
      return { fetch_after_attempt: false, destination: { numbers: out.numbers }, record: true, recording_channels: 'dual', max_ringing_duration: out.ringSeconds, dial_whom_simultaneously: out.ringAll };
    });
  }
}

/** Routes of IvrRoutingController (Express). */
export const IvrRoutingRoutes = controller({ prefix: 'ivr/v1/:org/:token', create: (get) => new IvrRoutingController(get(DbService)) }, (r, c) => {
  r.get('', {}, (req) => c.get(param(req, 'org'), param(req, 'token'), query(req)));
  r.post('', { status: 200 }, (req) => c.post(param(req, 'org'), param(req, 'token'), query(req), req));
});
