import { activity } from '../../common/lead-ops';
import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import type { Response } from 'express';
import { z } from 'zod';
import { MANAGED_CALLING, MANAGED_CALLING_NAME, normalizeMobile } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { contact, fieldAccess } from '../../common/field-access';
import { live } from '../../common/live';
import { notify } from '../../common/notify';
import { keyedHash, randomCode } from '../../auth/crypto';
import { endDevices } from '../../auth/sessions';
import { readConfig } from '../integration-runtime';
import { attachToLead } from './call-pipeline';
import { CALL_PROVIDERS, CallingService } from './calling.service';
import { rememberCloudDial } from './cloud-dials';
import { dialerFor } from './dialers';
import { managedDial, managedLine, managedStatus } from './managed-calling';
import { controller, param, query, type EventStream } from '../../http/router';

const ListQuery = z.object({
  from: z.coerce.date().optional(), to: z.coerce.date().optional(), userId: z.string().uuid().optional(), leadId: z.string().uuid().optional(),
  channel: z.enum(['sim', 'cloud', 'manual']).optional(), direction: z.enum(['outbound', 'inbound']).optional(), answered: z.enum(['true', 'false']).optional(),
  view: z.enum(['all', 'unmatched']).default('all'), limit: z.coerce.number().int().min(1).max(500).default(200),
});
// via: the paired phone or cloud calling; provider: one cloud connection by its key (e.g. 'exotel'), else the default one
const Dial = z.object({ via: z.enum(['phone', 'cloud']).optional(), provider: z.string().max(40).optional() });
const Comment = z.object({ body: z.string().trim().min(1).max(1000), atSec: z.number().int().min(0).max(36_000).nullable().optional() });

/** Calls of every channel: log with filters, recordings (permission + audit), unmatched calls, dialing, paired phones, live stream. */
export class CallsController {
  constructor(private db: DbService, private calling: CallingService) {}

  list(query: unknown) {
    const q = parse(ListQuery, query);
    return this.db.tenant(async (tx) => {
      const a = auth();
      const where: Prisma.CallWhereInput = {
        ...(q.from || q.to ? { startedAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
        ...(q.userId ? { userId: q.userId } : {}), ...(q.channel ? { channel: q.channel } : {}), ...(q.direction ? { direction: q.direction } : {}),
        ...(q.answered ? { answered: q.answered === 'true' } : {}), ...(q.leadId ? { leadId: q.leadId } : {}),
      };
      let rows;
      if (q.view === 'unmatched') {
        // Unmatched calls: the caller's own, or everyone's for people who can assign leads.
        rows = await tx.call.findMany({ where: { ...where, leadId: null, ...(a.permissions['crm.lead.assign'] ? {} : { userId: a.userId }) }, orderBy: { startedAt: 'desc' }, take: q.limit });
      } else {
        const leads = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), ...(q.leadId ? [{ id: q.leadId }] : [])] }, select: { id: true }, take: 50_000 });
        rows = await tx.call.findMany({ where: { ...where, OR: [{ leadId: { in: leads.map((l) => l.id) } }, { leadId: null, userId: a.userId }] }, orderBy: { startedAt: 'desc' }, take: q.limit });
      }
      const fa = await fieldAccess(tx);
      const notes = await tx.callComment.groupBy({ by: ['callId'], where: { callId: { in: rows.map((r) => r.id) }, isArchived: false }, _count: true });
      const [users, leadRows, opts] = await Promise.all([
        tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId).filter(Boolean) as string[])] } }, select: { id: true, name: true } }),
        tx.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId).filter(Boolean) as string[] } }, select: { id: true, workspaceId: true, customer: { select: { name: true } } } }),
        tx.workspaceOption.findMany({ where: { kind: 'call_disposition' }, select: { workspaceId: true, value: true, label: true } }),
      ]);
      const canListen = !!a.permissions['crm.call.recording'];
      return rows.map((r) => ({
        id: r.id, channel: r.channel, provider: r.provider, direction: r.direction, phone: contact(fa, 'mobile', r.phone), startedAt: r.startedAt, ringSec: r.ringSec, talkSec: r.talkSec,
        answered: r.answered, withSupport: !!r.ticketId || r.support === true, disposition: r.disposition, dispositionLabel: opts.find((o) => o.workspaceId === r.workspaceId && o.value === r.disposition)?.label ?? r.disposition,
        remark: r.remark, leadId: r.leadId, customerName: leadRows.find((l) => l.id === r.leadId)?.customer.name ?? null, userId: r.userId,
        userName: users.find((u) => u.id === r.userId)?.name ?? null, isVoicemail: r.isVoicemail, voicemailDroppedAt: r.voicemailDroppedAt, hasTranscript: !!r.transcript, aiSummary: r.aiSummary, aiSentiment: r.aiSentiment, aiNextSteps: r.aiNextSteps, recording: r.recordingStatus, canListen: canListen && ['ready', 'link'].includes(r.recordingStatus), canComment: canListen, comments: notes.find((n) => n.callId === r.id)?._count ?? 0,
      }));
    });
  }

  /** Plays a recording (decrypted on the fly) or opens the provider's link. Needs the listening permission; audited. */
  async recording(id: string, res: Response, as?: string) {
    const call = await this.db.tenant(async (tx) => {
      const c = await this.visibleCall(tx, id, 'crm.call.recording');
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call', entityId: id, action: 'call.recording_played', newValue: { leadId: c.leadId } });
      return c;
    });
    const r = await this.calling.recording(call);
    if (!r) throw new NotFoundException({ code: 'NO_RECORDING', message: 'This call has no recording' });
    // Browsers cannot follow a cross-site redirect with fetch: ?as=json returns the provider link instead.
    if ('link' in r) return as === 'json' ? res.json({ url: r.link }) : res.redirect(302, r.link!);
    res.setHeader('Content-Type', r.mime);
    res.setHeader('Content-Length', String(r.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    return res.end(r.data);
  }

  // ── Coaching comments ──

  comments(id: string) {
    return this.db.tenant(async (tx) => {
      await this.visibleCall(tx, id, 'crm.call.recording');
      const rows = await tx.callComment.findMany({ where: { callId: id, isArchived: false }, orderBy: [{ atSec: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: 200 });
      const people = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.authorId) } }, select: { id: true, name: true } });
      return rows.map((r) => ({ id: r.id, body: r.body, atSec: r.atSec, createdAt: r.createdAt, authorName: people.find((p) => p.id === r.authorId)?.name ?? '', mine: r.authorId === auth().userId }));
    });
  }

  /** A coaching note on a call; the person who made the call is told. */
  addComment(id: string, body: unknown) {
    const input = parse(Comment, body);
    return this.db.tenant(async (tx) => {
      const c = await this.visibleCall(tx, id, 'crm.call.recording');
      const row = await tx.callComment.create({ data: { tenantId: tenantId(), callId: id, authorId: auth().userId, atSec: input.atSec ?? null, body: input.body } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call', entityId: id, action: 'call.comment_added', newValue: { commentId: row.id, atSec: row.atSec } });
      if (c.userId && c.userId !== auth().userId) await notify(tx, [c.userId], { type: 'coaching', title: `${auth().name} commented on your call`, body: input.body, link: `/app/calls?coach=${id}` });
      return { id: row.id };
    });
  }

  /** Removes a comment from view (kept in the database). Its author or someone who can assign leads. */
  archiveComment(id: string) {
    return this.db.tenant(async (tx) => {
      const row = await tx.callComment.findUnique({ where: { id } });
      if (!row) throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found' });
      const c = await this.visibleCall(tx, row.callId, 'crm.call.recording');
      if (row.authorId !== auth().userId && !auth().permissions['crm.lead.assign']) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You can remove only your own comments' });
      await tx.callComment.update({ where: { id }, data: { isArchived: true } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call', entityId: row.callId, action: 'call.comment_removed', oldValue: { commentId: id } });
      return { ok: true };
    });
  }

  /** Puts an unmatched call on a lead. */
  link(id: string, body: unknown) {
    const { leadId } = parse(z.object({ leadId: z.string().uuid() }), body);
    return this.db.tenant(async (tx) => {
      const call = await tx.call.findUnique({ where: { id } });
      if (!call || (call.userId !== auth().userId && !auth().permissions['crm.lead.assign'])) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
      if (call.leadId) throw new BadRequestException({ code: 'ALREADY_LINKED', message: 'This call is already on a lead' });
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: leadId }] } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      await attachToLead(tx, call.id, lead, call.userId ?? auth().userId);
      await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'call', entityId: id, action: 'call.linked', newValue: { leadId } });
      live.publish(tenantId(), { type: 'call.logged', leadId, userId: call.userId, callId: id });
      return { ok: true };
    });
  }

  /** "Call" on a lead: the person's paired phone dials it (SIM), or the cloud provider connects them. */
  /** Leaves the recorded message on an unanswered outgoing cloud call (voicemail drop), once. */
  async voicemailDrop(id: string) {
    const { call, cfg } = await this.db.tenant(async (tx) => {
      const call = await tx.call.findUnique({ where: { id } });
      if (!call?.leadId || !(await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: call.leadId }] }, select: { id: true } }))) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
      if (call.direction !== 'outbound' || call.answered) throw new BadRequestException({ code: 'NOT_UNANSWERED', message: 'A voicemail can be left only on an unanswered outgoing call' });
      if (call.voicemailDroppedAt) throw new BadRequestException({ code: 'ALREADY_DROPPED', message: 'A voicemail was already left for this call' });
      const conn = await tx.integrationConnection.findFirst({ where: { key: { in: call.provider ? [call.provider] : [...CALL_PROVIDERS] }, workspaceId: null, status: 'active' } });
      if (!conn) throw new BadRequestException({ code: 'NO_CLOUD', message: 'Cloud calling is not set up' });
      return { call, cfg: readConfig(conn.configEncrypted) };
    });
    await this.calling.dropVoicemail(cfg, call.phone);
    return this.db.tenant(async (tx) => {
      await tx.call.update({ where: { id }, data: { voicemailDroppedAt: new Date() } });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: call.leadId! } });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'remark', remark: 'Left a recorded voicemail after an unanswered call', data: { callId: id } }) });
      return { ok: true };
    });
  }

  async dial(id: string, body: unknown) {
    const input = parse(Dial, body ?? {});
    const a = auth();
    const { lead, device, clouds, me } = await this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id }] }, include: { customer: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      if (!lead.customer.mobile) throw new BadRequestException({ code: 'NO_NUMBER', message: 'This lead has no mobile number' });
      const device = a.features.has('module.sim_calling') ? await tx.device.findFirst({ where: { userId: a.userId, revokedAt: null } }) : null;
      // Every active calling connection that can place calls (built-in adapter or its own click-to-call address)
      const conns = a.features.has('module.telephony') ? await tx.integrationConnection.findMany({ where: { workspaceId: null, status: 'active' }, orderBy: { activatedAt: 'desc' } }) : [];
      const clouds = conns.map((c) => ({ key: c.key, cfg: readConfig(c.configEncrypted) }))
        .map((c) => ({ ...c, dialer: dialerFor(c.key, c.cfg) }))
        .filter((c): c is typeof c & { dialer: NonNullable<typeof c.dialer> } => !!c.dialer);
      const me = await tx.user.findUniqueOrThrow({ where: { id: a.userId } });
      return { lead, device, clouds, me };
    });
    // Which cloud connection: the one asked for, else the one marked "use for the Call button", else the one
    // whose business line is the lead's, else the most recently activated one that has all its settings.
    const ready = clouds.filter((c) => !c.dialer.missing(c.cfg));
    // Without an account of their own that is ready, people call through UBOS Calling when the owner gave it to them.
    const wantsManaged = input.provider === MANAGED_CALLING || (!input.provider && !ready.length);
    const managed = wantsManaged && a.features.has('module.telephony') ? await managedLine(this.db.platform, tenantId()) : null;
    const cloud = managed ? null : input.provider
      ? clouds.find((c) => c.key === input.provider) ?? null
      : ready.find((c) => c.cfg.values.dialDefault === 'yes') ?? ready.find((c) => c.cfg.values.businessLine === lead.workspaceId) ?? ready[0] ?? clouds[0] ?? null;
    if (input.provider && !cloud && !managed) throw new BadRequestException({ code: 'NO_CLOUD', message: `${input.provider} is not connected for calling (Automation & Apps → Integrations)` });
    const via = input.provider ? 'cloud' : input.via ?? (device ? 'phone' : cloud || managed ? 'cloud' : null);
    if (via === 'phone') {
      if (!device) throw new BadRequestException({ code: 'NO_PHONE', message: 'Pair your phone first (My Security → My phone)' });
      const r = await this.db.tenant(async (tx) => {
        await tx.dialRequest.updateMany({ where: { userId: a.userId, status: 'pending' }, data: { status: 'expired' } });
        return tx.dialRequest.create({ data: { tenantId: tenantId(), userId: a.userId, leadId: lead.id, phone: lead.customer.mobile! } });
      });
      live.publish(tenantId(), { type: 'dial.requested', leadId: lead.id, userId: a.userId });
      return { via: 'phone', requestId: r.id, message: `Your phone (${device.name}) will dial ${lead.customer.name}` };
    }
    if (via === 'cloud' && managed) {
      const agent = normalizeMobile(me.mobile);
      if (!agent) throw new BadRequestException({ code: 'NO_AGENT_NUMBER', message: `Add your mobile number to your user profile — ${MANAGED_CALLING_NAME} rings it first` });
      const customer = normalizeMobile(lead.customer.mobile)!;
      const ref = await managedDial(this.db.platform, managed, { tenantId: tenantId(), userId: a.userId, agent, customer });
      await this.placed(lead, MANAGED_CALLING, ref, agent, customer);
      return { via: 'cloud', provider: MANAGED_CALLING, message: `${MANAGED_CALLING_NAME} is ringing your phone; ${lead.customer.name} is connected when you answer` };
    }
    if (via === 'cloud') {
      if (!cloud) throw new BadRequestException({ code: 'NO_CLOUD', message: 'Cloud calling is not set up — connect a calling provider in Automation & Apps → Integrations' });
      const missing = cloud.dialer.missing(cloud.cfg);
      if (missing) throw new BadRequestException({ code: 'CLOUD_INCOMPLETE', message: `${cloud.dialer.name}: ${missing}` });
      const agent = normalizeMobile(me.mobile);
      if (!agent) throw new BadRequestException({ code: 'NO_AGENT_NUMBER', message: `Add your mobile number to your user profile — ${cloud.dialer.name} rings it first` });
      const customer = normalizeMobile(lead.customer.mobile)!;
      const webhookUrl = cloud.cfg.webhookToken ? `${(process.env.API_PUBLIC_URL ?? 'http://localhost:4000').replace(/\/$/, '')}/hooks/${ctx().tenant!.slug}/${cloud.key}/${cloud.cfg.webhookToken}` : null;
      const ref = await cloud.dialer.dial(cloud.cfg, { agent, customer, webhookUrl });
      await this.placed(lead, cloud.key, ref || null, agent, customer);
      return { via: 'cloud', provider: cloud.key, message: `${cloud.dialer.name} is ringing your phone; ${lead.customer.name} is connected when you answer` };
    }
    throw new BadRequestException({ code: 'NO_CALLING', message: 'Pair your phone (My Security → My phone) or connect a calling provider (Automation & Apps → Integrations) to call from UBOS' });
  }

  /** Whether this organization can place cloud calls, and through whom: its own account first, else UBOS Calling. */
  async cloudReady(): Promise<{ ready: boolean; name: string | null; missing: string | null }> {
    if (!auth().features.has('module.telephony')) return { ready: false, name: null, missing: null };
    const conns = await this.db.tenant((tx) => tx.integrationConnection.findMany({ where: { workspaceId: null, status: 'active' }, orderBy: { activatedAt: 'desc' } }));
    const own = conns.map((c) => ({ cfg: readConfig(c.configEncrypted), key: c.key })).flatMap(({ cfg, key }) => { const d = dialerFor(key, cfg); return d ? [{ name: d.name, missing: d.missing(cfg) }] : []; });
    const ok = own.find((d) => !d.missing);
    if (ok) return { ready: true, name: ok.name, missing: null };
    if ((await this.managed()).on) return { ready: true, name: MANAGED_CALLING_NAME, missing: null };
    return { ready: false, name: own[0]?.name ?? null, missing: own[0]?.missing ?? null };
  }

  /** After the provider took a click-to-call: remembered for its call report, and audited. */
  private placed(lead: { id: string; workspaceId: string }, provider: string, ref: string | null, agent: string, customer: string) {
    return this.db.tenant(async (tx) => {
      await rememberCloudDial(tx, { tenantId: tenantId(), provider, ref, agent, customer, userId: auth().userId, leadId: lead.id });
      await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'lead', entityId: lead.id, action: 'call.click_to_call', newValue: { provider } });
    });
  }

  /** UBOS Calling for this organization: numbers and this month's minutes, when the owner switched it on. */
  managed() { return managedStatus(this.db, tenantId()); }

  // ── Phones ──

  /** A 6-digit code (10 minutes) to pair the phone app with this person. */
  async pairCode() {
    const code = randomCode();
    return this.db.tenant(async (tx) => {
      await tx.pairingCode.updateMany({ where: { userId: auth().userId, usedAt: null }, data: { usedAt: new Date() } });
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      await tx.pairingCode.create({ data: { tenantId: tenantId(), userId: auth().userId, codeHash: keyedHash(`pair:${tenantId()}:${code}`), expiresAt } });
      return { code, expiresAt, org: ctx().tenant!.slug };
    });
  }

  devices(all?: string) {
    return this.db.tenant(async (tx) => {
      const everyone = all === 'true' && !!auth().permissions['org.user.manage'];
      const rows = await tx.device.findMany({ where: everyone ? {} : { userId: auth().userId }, orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }], take: 500 });
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true } });
      return rows.map(({ tokenHash: _t, ...d }) => ({ ...d, userName: users.find((u) => u.id === d.userId)?.name ?? '' }));
    });
  }

  revoke(id: string) {
    return this.db.tenant(async (tx) => {
      const d = await tx.device.findUnique({ where: { id } });
      if (!d) throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Phone not found' });
      if (d.userId !== auth().userId && !auth().permissions['org.user.manage']) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You can unpair only your own phone' });
      await endDevices(tx, { id });
      if (!d.revokedAt) await tx.device.update({ where: { id }, data: { revokedById: auth().userId } });
      await this.db.audit(tx, { entity: 'device', entityId: id, action: 'device.revoked', oldValue: { name: d.name, userId: d.userId } });
      return { ok: true };
    });
  }

  // ── Live updates ──

  /** Server-sent events for open browsers: ids only — the page re-reads through the normal API. */
  stream(): EventStream {
    const t = tenantId();
    return (send) => {
      const off = live.subscribe(t, (e) => send({ type: e.type, data: e }));
      const ping = setInterval(() => send({ type: 'ping', data: {} }), 25_000);
      return () => { off(); clearInterval(ping); };
    };
  }

  private async visibleCall(tx: Tx, id: string, perm: 'crm.lead.view' | 'crm.call.recording') {
    const c = await tx.call.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
    if (c.leadId) {
      const ok = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, perm), { id: c.leadId }] }, select: { id: true } });
      if (!ok) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
    } else if (c.userId !== auth().userId && !auth().permissions['crm.lead.assign']) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
    return c;
  }
}

/** Routes of CallsController (Express). */
export const CallsRoutes = controller({ prefix: 'api/v1', feature: 'module.followups', create: (get) => new CallsController(get(DbService), get(CallingService)) }, (r, c) => {
  r.get('calls', { perm: 'crm.lead.view' }, (req) => c.list(query(req)));
  r.get('calls/managed', { perm: 'crm.lead.view' }, () => c.managed());
  r.get('calls/:id/recording', { perm: 'crm.call.recording', manual: true }, (req, res) => c.recording(param(req, 'id'), res, query(req, 'as')));
  r.get('calls/:id/comments', { perm: 'crm.call.recording' }, (req) => c.comments(param(req, 'id')));
  r.post('calls/:id/comments', { perm: 'crm.call.recording' }, (req) => c.addComment(param(req, 'id'), req.body));
  r.post('calls/comments/:id/archive', { perm: 'crm.call.recording' }, (req) => c.archiveComment(param(req, 'id')));
  r.post('calls/:id/link', { perm: 'crm.lead.update' }, (req) => c.link(param(req, 'id'), req.body));
  r.post('calls/:id/voicemail-drop', { perm: 'crm.lead.update' }, (req) => c.voicemailDrop(param(req, 'id')));
  r.post('leads/:id/dial', { perm: 'crm.lead.update' }, (req) => c.dial(param(req, 'id'), req.body));
  r.post('devices/pair-code', { feature: 'module.sim_calling' }, () => c.pairCode());
  r.get('devices', {}, (req) => c.devices(query(req, 'all')));
  r.post('devices/:id/revoke', {}, (req) => c.revoke(param(req, 'id')));
  r.get('stream', { sse: true, feature: 'module.crm' }, () => c.stream()); // live updates for every page, not only calls
});
