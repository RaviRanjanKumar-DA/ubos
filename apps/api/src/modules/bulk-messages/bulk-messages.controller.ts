import type { Request } from 'express';
import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import {
  BULK_FIELDS_FOR, BULK_LIMITS, BULK_REPEATS, bulkHours, FILL, isEmail, nextAllowed, nextRepeat, normalizeMobile, readPeople, toCsv, waCannotSend, waCost, waNeeds, waTier,
  type BulkAudienceKind, type BulkChannel, type BulkCounts, type WaExtras,
} from '@ubos/shared';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { contact, fieldAccess } from '../../common/field-access';
import { readBody } from '../../common/read-body';
import { rateLimit } from '../../common/rate-limit';
import { scopedPeople } from '../../common/scope';
import { controller, param, query } from '../../http/router';
import { WhatsAppService, type MessageTemplate } from '../whatsapp/whatsapp.service';
import { asSent, Audience, bulkPerm, needsOf, resolveAudience, typedBlanks } from './audience';
import { BulkSender } from './bulk-sender';

type Bulk = Prisma.BulkMessageGetPayload<object>;
const Fill = z.string().regex(FILL, 'Choose what fills each blank');
const Body = z.object({
  name: z.string().trim().min(2).max(80), purpose: z.enum(['marketing', 'reminder', 'class', 'information', 'other']), channel: z.enum(['whatsapp', 'sms', 'email']),
  templateId: z.string().uuid().nullable().default(null), fill: z.array(Fill).max(20).default([]),
  subject: z.string().trim().max(200).nullable().default(null), body: z.string().trim().max(5000).nullable().default(null),
  audience: Audience, skipDays: z.number().int().min(0).max(90).default(0), perMinute: z.number().int().min(1).max(BULK_LIMITS.perMinuteMax).default(300), dayOnly: z.boolean().default(false),
});
const Start = z.object({
  sendAt: z.string().datetime({ offset: true }).nullable().default(null), repeat: z.enum(Object.keys(BULK_REPEATS) as [keyof typeof BULK_REPEATS]).default('none'), repeatUntil: z.string().datetime({ offset: true }).nullable().default(null),
});
const gone = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This message was not found' });
const bad = (code: string, message: string) => new BadRequestException({ code, message });
/** Sending may be changed only before it starts. */
const EDITABLE = ['draft'];
const MAX_LIST = 2 * 1024 * 1024;

/** Bulk messages (8.40): one message to many people on WhatsApp, SMS or email, now, later or again and again. */
export class BulkMessagesController {
  constructor(private db: DbService, private wa: WhatsAppService, private sender: BulkSender) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw bad('WORKSPACE_REQUIRED', 'Choose a business line first');
    return ws;
  }
  private channels() { return (['whatsapp', 'sms', 'email'] as const).filter((c) => auth().permissions[bulkPerm(c)]); }
  private need(channel: string) { if (!auth().permissions[bulkPerm(channel)]) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You may not send bulk messages on this channel' }); }

  /** Messages this person may see: everything of the business line, or their own people's when their rights cover less. */
  private async mine(tx: Tx): Promise<Prisma.BulkMessageWhereInput> {
    const or: Prisma.BulkMessageWhereInput[] = [];
    for (const channel of this.channels()) { const people = await scopedPeople(tx, auth().permissions[bulkPerm(channel)]); or.push({ channel, ...(people ? { createdById: { in: people } } : {}) }); }
    return { workspaceId: this.ws(), OR: or.length ? or : [{ id: '__none__' }] };
  }
  private async one(tx: Tx, id: string) {
    const b = await tx.bulkMessage.findFirst({ where: { AND: [await this.mine(tx), { id }] } });
    if (!b) throw gone();
    return b;
  }
  private note(tx: Tx, b: Pick<Bulk, 'id' | 'workspaceId'>, action: string, newValue?: object) { return this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'bulk_message', entityId: b.id, action: `bulk_message.${action}`, newValue: newValue as never }); }

  // ── Choices for the form ──

  options() {
    const ws = this.ws(), channels = this.channels();
    if (!channels.length) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You may not send bulk messages' });
    const can = (feature: string) => auth().features.has(feature as never) && !!auth().permissions['events.manage'];
    return this.db.tenant(async (tx) => {
      const fa = await fieldAccess(tx);
      const [templates, lists, packages, batches, events, fields, sms, setting] = await Promise.all([
        tx.messageTemplate.findMany({ where: { channel: { in: channels }, isArchived: false }, orderBy: { name: 'asc' }, take: 500 }),
        tx.leadList.findMany({ where: { isArchived: false, OR: [{ workspaceId: null }, { workspaceId: ws }] }, orderBy: { name: 'asc' }, take: 300, select: { id: true, name: true, kind: true } }),
        tx.package.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { name: 'asc' }, take: 500, select: { id: true, name: true } }),
        can('svc.batches') ? tx.batch.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { students: { where: { leftOn: null } } } } } }) : [],
        can('module.events') ? tx.event.findMany({ where: { workspaceId: ws, isArchived: false, status: { in: ['published', 'completed'] } }, orderBy: { startsAt: 'desc' }, take: 100, select: { id: true, title: true, startsAt: true } }) : [],
        tx.leadField.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { position: 'asc' }, select: { key: true, label: true } }),
        tx.integrationConnection.count({ where: { key: 'sms_dlt', workspaceId: null, status: 'active' } }),
        tx.whatsAppSetting.findFirst({ select: { health: true } }),
      ]);
      return {
        channels: { whatsapp: channels.includes('whatsapp') ? { connected: !!(await this.wa.config(tx)) } : null, sms: channels.includes('sms') ? { connected: !!sms } : null, email: channels.includes('email') ? { connected: true } : null },
        templates: templates.map((t) => ({ id: t.id, channel: t.channel, name: t.name, language: t.language, category: t.category, body: t.body, subject: t.subject, variables: t.variables, extras: t.extras, blocked: t.channel === 'whatsapp' ? this.blocked(t) : null })),
        lists, packages, batches: batches.map((b) => ({ id: b.id, name: b.name, students: b._count.students })), events,
        fields: fields.filter((f) => fa.of(`cf:${f.key}`) !== 'hidden' && fa.of(`cf:${f.key}`) !== 'masked').map((f) => ({ key: `cf:${f.key}`, label: f.label })),
        tier: waTier((setting?.health as { tier?: string } | null)?.tier) ?? null, maxPeople: BULK_LIMITS.people,
      };
    });
  }
  /** Why a WhatsApp template cannot be used; how its blanks are filled can still be chosen here. */
  private blocked(t: MessageTemplate) { return waCannotSend({ ...t, extras: t.extras as unknown as WaExtras }); }

  // ── Making and changing ──

  private async check(tx: Tx, b: z.infer<typeof Body>) {
    this.need(b.channel);
    const kind: BulkAudienceKind = b.audience.kind;
    const t = b.templateId ? await tx.messageTemplate.findFirst({ where: { id: b.templateId, channel: b.channel, isArchived: false } }) : null;
    if (b.templateId && !t) throw bad('TEMPLATE_NOT_FOUND', 'Choose a template of this channel');
    if (b.fill.length && t && b.fill.length !== t.variables.length) throw bad('VARIABLES_MISMATCH', `This template has ${t.variables.length} blank(s). Say what fills each one`);
    const fa = await fieldAccess(tx);
    const allowed = new Set<string>(BULK_FIELDS_FOR[kind]);
    for (const n of t ? b.fill : typedBlanks(`${b.subject ?? ''} ${b.body ?? ''}`)) {
      if (n.startsWith('text:') || (n.startsWith('col:') && kind === 'numbers')) continue;
      if (n.startsWith('cf:')) { if ((kind === 'leads' || kind === 'customers') && !['hidden', 'masked'].includes(fa.of(n))) continue; }
      else if (allowed.has(n)) continue;
      throw bad('BAD_BLANK', `"${n}" cannot fill a blank for these people`);
    }
  }

  create(body: unknown) {
    const input = parse(Body, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      await this.check(tx, input);
      const b = await tx.bulkMessage.create({ data: { tenantId: tenantId(), workspaceId: ws, createdById: auth().userId, ...input, audience: input.audience as Prisma.InputJsonValue } });
      return { id: b.id };
    });
  }

  update(id: string, body: unknown) {
    const input = parsePatch(Body.partial(), body);
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      if (!EDITABLE.includes(b.status)) throw bad('STARTED', 'This message was started already. Stop it first, or make a copy');
      const next = parse(Body, { ...b, ...input });
      await this.check(tx, next);
      if (next.channel !== b.channel) await tx.bulkMessageRecipient.deleteMany({ where: { bulkId: id } }); // numbers do not fit emails
      await tx.bulkMessage.update({ where: { id }, data: { ...input, ...(input.audience ? { audience: input.audience as Prisma.InputJsonValue } : {}) } });
      return { ok: true };
    });
  }

  /** A pasted or uploaded list, sent as plain text. It replaces the list that was there. */
  async people(id: string, req: Request) {
    const text = (await readBody(req, MAX_LIST)).toString('utf8');
    const b = await this.db.tenant((tx) => this.one(tx, id));
    this.need(b.channel);
    if (!EDITABLE.includes(b.status)) throw bad('STARTED', 'This message was started already');
    const list = readPeople(text, b.channel as BulkChannel);
    if (!list.people.length) throw bad('EMPTY_LIST', b.channel === 'email' ? 'No email address was found in this list' : 'No mobile number was found in this list');
    if (list.people.length > BULK_LIMITS.pasted) throw bad('TOO_MANY', `A list can have at most ${BULK_LIMITS.pasted.toLocaleString('en-IN')} people`);
    await this.db.tenant(async (tx) => {
      await tx.bulkMessageRecipient.deleteMany({ where: { bulkId: id } });
      for (let i = 0; i < list.people.length; i += 1000) await tx.bulkMessageRecipient.createMany({ data: list.people.slice(i, i + 1000).map((p) => ({ tenantId: b.tenantId, bulkId: id, name: p.name, address: p.address, data: { v: p.data }, status: 'listed' })) });
    }, { timeoutMs: 30_000 });
    return { people: list.people.length, invalid: list.invalid, twice: list.twice, columns: list.columns };
  }

  /** Who would get it now: how many, who is left out and why, the message for the first people, and the cost. */
  preview(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      this.need(b.channel);
      const r = await resolveAudience(tx, b);
      const fa = await fieldAccess(tx);
      // Words this person may not see stay hidden here too.
      const shown = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'mobile' ? contact(fa, 'mobile', x) ?? '…' : k.startsWith('cf:') && ['hidden', 'masked'].includes(fa.of(k)) ? '…' : x]));
      const t = b.templateId ? await tx.messageTemplate.findUnique({ where: { id: b.templateId } }) : null;
      const india = r.people.filter((p) => p.address.startsWith('+91')).length;
      const setting = b.channel === 'whatsapp' ? await tx.whatsAppSetting.findFirst({ select: { health: true } }) : null;
      return {
        count: r.people.length, found: r.found, left: r.left,
        sample: r.people.slice(0, 5).map((p) => ({ name: p.name, address: contact(fa, b.channel === 'email' ? 'email' : 'mobile', p.address), values: shown(p.data.v) })),
        cost: b.channel === 'whatsapp' && t ? { category: t.category, rupees: waCost(t.category, india), abroad: r.people.length - india } : null,
        blocked: t && b.channel === 'whatsapp' ? this.blocked(asSent(t, b.fill)) : null,
        tier: waTier((setting?.health as { tier?: string } | null)?.tier) ?? null, needs: needsOf(b, t),
      };
    }, { timeoutMs: 60_000 });
  }

  /** The message to one's own phone or mailbox first. */
  async trial(id: string, body: unknown) {
    const { to } = parse(z.object({ to: z.string().trim().min(5).max(160) }), body);
    rateLimit(`bulk-trial:${tenantId()}:${auth().userId}`, 10);
    const { b, values, address } = await this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      this.need(b.channel);
      const address = b.channel === 'email' ? (isEmail(to.toLowerCase()) ? to.toLowerCase() : null) : normalizeMobile(to);
      if (!address) throw bad('INVALID', b.channel === 'email' ? 'Write a full email address' : 'Write a full mobile number');
      const t = b.templateId ? await tx.messageTemplate.findUnique({ where: { id: b.templateId } }) : null;
      // The first person's words would show their details to somebody else: made-up words are used.
      const demo: Record<string, string> = { name: auth().name, first_name: auth().name, mobile: '+919800000000', city: 'Mumbai', owner: auth().name, business: ctx().tenant!.name, batch: 'Morning batch', class_day: 'Mon 4 Jan', class_time: '5:00 pm', event: 'Our event', event_day: 'Mon 4 Jan', event_time: '5:00 pm', event_link: 'https://example.com' };
      const s = t ? asSent(t, b.fill) : null;
      const needs = s ? (s.channel === 'whatsapp' ? waNeeds({ variables: s.variables, extras: s.extras as unknown as WaExtras }) : s.variables) : needsOf(b, null);
      return { b, address, values: { ...demo, ...Object.fromEntries(needs.filter((n) => !(n in demo) && !n.startsWith('text:')).map((n) => [n, 'Example'])) } };
    });
    await this.sender.trial(b, address, values);
    return { ok: true };
  }

  async start(id: string, body: unknown) {
    const input = parse(Start, body);
    const out = await this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      this.need(b.channel);
      if (b.status !== 'draft') throw bad('STARTED', 'This message was started already');
      const t = b.templateId ? await tx.messageTemplate.findFirst({ where: { id: b.templateId, isArchived: false } }) : null;
      if (b.channel !== 'email' && !t) throw bad('TEMPLATE_REQUIRED', b.channel === 'whatsapp' ? 'WhatsApp allows only an approved template for messages to many people. Choose one' : 'India’s DLT rule allows only a registered SMS template. Choose one');
      if (b.channel === 'email' && !t && !(b.subject && b.body)) throw bad('NO_TEXT', 'Write the subject and the message first');
      if (b.channel === 'whatsapp') { const no = this.blocked(asSent(t!, b.fill)); if (no) throw bad('TEMPLATE_NOT_READY', no); if (!(await this.wa.config(tx))) throw bad('WHATSAPP_OFF', 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)'); }
      if (b.channel === 'sms' && !(await tx.integrationConnection.count({ where: { key: 'sms_dlt', workspaceId: null, status: 'active' } }))) throw bad('SMS_OFF', 'SMS is not connected (Integrations → SMS (DLT))');
      const a = b.audience as unknown as z.infer<typeof Audience>;
      if (a.kind === 'numbers' && !a.agreed) throw bad('CONSENT_REQUIRED', 'Confirm that these people agreed to get messages from you');
      if (a.kind === 'numbers' && !(await tx.bulkMessageRecipient.count({ where: { bulkId: id, status: 'listed' } }))) throw bad('EMPTY_LIST', 'Add the list of people first');
      const now = new Date();
      let at = input.sendAt ? new Date(input.sendAt) : now;
      if (at.getTime() > now.getTime() + 366 * 86_400_000) throw bad('TOO_FAR', 'Choose a time within one year');
      if (at < now) at = now;
      const until = input.repeatUntil ? new Date(input.repeatUntil) : null;
      if (input.repeat !== 'none' && until && !(nextRepeat(at, input.repeat, at)! <= until)) throw bad('ENDS_TOO_SOON', 'The last day is before the message repeats even once');
      const again = input.repeat !== 'none';
      const claimed = await tx.bulkMessage.updateMany({ where: { id, status: 'draft' }, data: { status: again ? 'repeating' : 'scheduled', sendAt: at, repeat: input.repeat, repeatUntil: again ? until : null, startedById: auth().userId, startedAt: again ? at : null, note: null } });
      if (!claimed.count) throw bad('STARTED', 'This message was started already');
      await this.note(tx, b, 'started', { name: b.name, channel: b.channel, audience: a.kind, sendAt: at, repeat: input.repeat });
      return { ok: true, sendAt: nextAllowed(at, bulkHours(b.purpose, b.dayOnly)) };
    });
    void this.sender.runTenant(ctx().tenant!);
    return out;
  }

  private move(id: string, from: string[], to: string, action: string, extra: Prisma.BulkMessageUpdateManyMutationInput = {}) {
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      this.need(b.channel);
      const n = await tx.bulkMessage.updateMany({ where: { id, status: { in: from } }, data: { status: to, ...extra } });
      if (!n.count) throw bad('NOT_NOW', 'This is not possible any more. Load the page again');
      await this.note(tx, b, action);
      return b;
    });
  }
  async pause(id: string) { await this.move(id, ['sending', 'scheduled', 'repeating'], 'paused', 'paused', { note: null }); return { ok: true }; }
  async resume(id: string) {
    const b = await this.db.tenant((tx) => this.one(tx, id));
    // A repeating message goes on from its next date, not from the ones that passed.
    if (b.repeat !== 'none' && !b.parentId) { const next = nextRepeat(b.startedAt ?? new Date(), b.repeat, new Date()); await this.move(id, ['paused'], 'repeating', 'resumed', { note: null, sendAt: b.sendAt && b.sendAt > new Date() ? b.sendAt : next }); }
    else await this.move(id, ['paused'], b.startedAt ? 'sending' : 'scheduled', 'resumed', { note: null });
    void this.sender.runTenant(ctx().tenant!);
    return { ok: true };
  }
  async cancel(id: string) {
    await this.move(id, ['scheduled', 'repeating', 'sending', 'paused'], 'cancelled', 'cancelled', { finishedAt: new Date(), note: null });
    await this.db.tenant((tx) => tx.bulkMessageRecipient.updateMany({ where: { bulkId: id, status: { in: ['queued', 'listed'] } }, data: { status: 'skipped', error: 'Cancelled before sending' } }));
    return { ok: true };
  }
  /** Tries the people again it failed for, except where it is not clear whether they got it. */
  async retry(id: string) {
    const n = await this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      this.need(b.channel);
      if (!['sent', 'paused'].includes(b.status) || !b.startedAt) throw bad('NOT_NOW', 'Wait until it has finished');
      const r = await tx.bulkMessageRecipient.updateMany({ where: { bulkId: id, status: 'failed', NOT: { error: { contains: 'not sent again' } } }, data: { status: 'queued', tries: 0, nextAt: new Date(), claimedAt: null, sentAt: null, messageId: null, error: null, errorCode: null } });
      if (!r.count) throw bad('NOTHING_FAILED', 'There is nobody to send to again');
      await tx.bulkMessage.update({ where: { id }, data: { status: 'sending', finishedAt: null, note: null } });
      await this.note(tx, b, 'retried', { people: r.count });
      return r.count;
    });
    void this.sender.runTenant(ctx().tenant!);
    return { people: n };
  }
  copy(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      this.need(b.channel);
      const a = b.audience as unknown as z.infer<typeof Audience>;
      const c = await tx.bulkMessage.create({ data: {
        tenantId: b.tenantId, workspaceId: b.workspaceId, name: `${b.name} (copy)`.slice(0, 80), purpose: b.purpose, channel: b.channel, templateId: b.templateId, fill: b.fill, subject: b.subject, body: b.body,
        audience: (a.kind === 'numbers' ? { ...a, agreed: false } : a) as Prisma.InputJsonValue, skipDays: b.skipDays, perMinute: b.perMinute, dayOnly: b.dayOnly, createdById: auth().userId,
      } });
      if (a.kind === 'numbers') await tx.$executeRaw`INSERT INTO "BulkMessageRecipient" ("id","tenantId","bulkId","name","address","data","status") SELECT gen_random_uuid()::text, "tenantId", ${c.id}, "name", "address", "data", 'listed' FROM "BulkMessageRecipient" WHERE "bulkId" = ${b.id}`;
      return { id: c.id };
    });
  }
  remove(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      if (b.status !== 'draft') throw bad('STARTED', 'Only a draft can be deleted. The report of a sent message stays');
      await tx.bulkMessage.delete({ where: { id } });
      await this.note(tx, b, 'deleted', { name: b.name });
      return { ok: true };
    });
  }

  // ── Reports ──

  private async counts(tx: Tx, ids: string[]) {
    const [people, messages, replies] = await Promise.all([
      tx.bulkMessageRecipient.groupBy({ by: ['bulkId', 'status'], where: { bulkId: { in: ids } }, _count: true }),
      tx.message.groupBy({ by: ['broadcastId', 'status'], where: { broadcastId: { in: ids }, direction: 'out' }, _count: true }),
      tx.bulkMessageRecipient.groupBy({ by: ['bulkId'], where: { bulkId: { in: ids }, repliedAt: { not: null } }, _count: true }),
    ]);
    return new Map(ids.map((id) => {
      const p = (s: string) => people.find((x) => x.bulkId === id && x.status === s)?._count ?? 0;
      const m = (s: string) => messages.find((x) => x.broadcastId === id && x.status === s)?._count ?? 0;
      const c: BulkCounts = { waiting: p('queued') + p('sending'), sent: p('sent'), failed: p('failed'), skipped: p('skipped'), read: m('read'), delivered: m('delivered') + m('read'), replied: replies.find((x) => x.bulkId === id)?._count ?? 0, total: 0 };
      c.total = c.waiting + c.sent + c.failed + c.skipped;
      return [id, c] as const;
    }));
  }
  private shape(b: Bulk, c: BulkCounts | undefined, names: Map<string, string>, templates: Map<string, string>) {
    return { id: b.id, name: b.name, purpose: b.purpose, channel: b.channel, status: b.status, sendAt: b.sendAt, repeat: b.repeat, repeatUntil: b.repeatUntil, parentId: b.parentId, startedAt: b.startedAt, finishedAt: b.finishedAt, createdAt: b.createdAt, note: b.note, by: names.get(b.createdById) ?? null, template: templates.get(b.templateId ?? '') ?? null, audience: (b.audience as { kind: string }).kind, counts: c };
  }
  private async names(tx: Tx, rows: Bulk[]) {
    const [users, templates] = await Promise.all([
      tx.user.findMany({ where: { id: { in: rows.map((r) => r.createdById) } }, select: { id: true, name: true } }),
      tx.messageTemplate.findMany({ where: { id: { in: rows.map((r) => r.templateId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
    ]);
    return [new Map(users.map((u) => [u.id, u.name])), new Map(templates.map((t) => [t.id, t.name]))] as const;
  }

  list(q: unknown) {
    const { parent, view } = parse(z.object({ parent: z.string().uuid().optional(), view: z.enum(['all', 'plan', 'done']).default('all') }), q);
    return this.db.tenant(async (tx) => {
      const where: Prisma.BulkMessageWhereInput = { AND: [await this.mine(tx), parent ? { parentId: parent } : {}, view === 'plan' ? { status: { in: ['draft', 'scheduled', 'repeating', 'sending', 'paused'] } } : view === 'done' ? { status: { in: ['sent', 'cancelled'] } } : {}] };
      const rows = await tx.bulkMessage.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
      const [counts, [names, templates]] = [await this.counts(tx, rows.map((r) => r.id)), await this.names(tx, rows)];
      return { rows: rows.map((b) => this.shape(b, counts.get(b.id), names, templates)) };
    });
  }

  detail(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      const [names, templates] = await this.names(tx, [b]);
      const reasons = await tx.bulkMessageRecipient.groupBy({ by: ['error'], where: { bulkId: id, status: { in: ['failed', 'skipped'] }, error: { not: null } }, _count: true, orderBy: { _count: { error: 'desc' } }, take: 10 });
      const listed = await tx.bulkMessageRecipient.count({ where: { bulkId: id, status: 'listed' } });
      // The headings of a pasted list, to fill blanks with.
      const first = listed ? await tx.bulkMessageRecipient.findMany({ where: { bulkId: id, status: 'listed' }, take: 20, select: { data: true } }) : [];
      const columns = [...new Set(first.flatMap((r) => Object.keys((r.data as { v?: object }).v ?? {})))].filter((k) => k.startsWith('col:')).map((k) => k.slice(4));
      return {
        ...this.shape(b, (await this.counts(tx, [id])).get(id), names, templates), canEdit: b.status === 'draft' && !!auth().permissions[bulkPerm(b.channel)], canExport: !!auth().permissions['crm.lead.export'], listed, columns,
        templateId: b.templateId, fill: b.fill, subject: b.subject, body: b.body, who: b.audience, skipDays: b.skipDays, perMinute: b.perMinute, dayOnly: b.dayOnly, left: b.left,
        reasons: reasons.map((r) => ({ text: r.error, count: r._count })),
      };
    });
  }

  private async rows(tx: Tx, b: Bulk, status: string | undefined, page: number, take: number) {
    const fa = await fieldAccess(tx);
    const rows = await tx.bulkMessageRecipient.findMany({ where: { bulkId: b.id, status: status === 'replied' ? undefined : status, ...(status === 'replied' ? { repliedAt: { not: null } } : {}) }, orderBy: [{ sentAt: 'desc' }, { id: 'asc' }], skip: page * take, take });
    const messages = new Map((await tx.message.findMany({ where: { id: { in: rows.map((r) => r.messageId).filter(Boolean) as string[] } }, select: { id: true, status: true } })).map((m) => [m.id, m.status]));
    return rows.map((r) => ({ id: r.id, name: r.name, address: contact(fa, b.channel === 'email' ? 'email' : 'mobile', r.address), leadId: r.leadId, status: r.status === 'sent' ? messages.get(r.messageId ?? '') ?? 'sent' : r.status, sentAt: r.sentAt, repliedAt: r.repliedAt, error: r.error }));
  }
  recipients(id: string, q: unknown) {
    const { status, page } = parse(z.object({ status: z.enum(['queued', 'sent', 'failed', 'skipped', 'replied', 'listed']).optional(), page: z.coerce.number().int().min(0).max(1000).default(0) }), q);
    return this.db.tenant(async (tx) => ({ rows: await this.rows(tx, await this.one(tx, id), status, page, 50) }));
  }
  export(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.one(tx, id);
      await this.note(tx, b, 'exported');
      const rows = await this.rows(tx, b, undefined, 0, BULK_LIMITS.people);
      return toCsv([['Name', b.channel === 'email' ? 'Email' : 'Mobile', 'Status', 'Sent at', 'Replied at', 'Reason'], ...rows.map((r) => [r.name, r.address, r.status, r.sentAt?.toISOString(), r.repliedAt?.toISOString(), r.error])]);
    }, { timeoutMs: 30_000 });
  }
}

/** Routes of BulkMessagesController (Express). Each handler checks the permission of the message's own channel. */
export const BulkMessagesRoutes = controller({ prefix: 'api/v1/bulk-messages', feature: 'svc.bulk_messages', create: (get) => new BulkMessagesController(get(DbService), get(WhatsAppService), get(BulkSender)) }, (r, c) => {
  r.get('', {}, (req) => c.list(query(req)));
  r.post('', {}, (req) => c.create(req.body));
  r.get('options', {}, () => c.options());
  r.get(':id', {}, (req) => c.detail(param(req, 'id')));
  r.patch(':id', {}, (req) => c.update(param(req, 'id'), req.body));
  r.delete(':id', {}, (req) => c.remove(param(req, 'id')));
  r.post(':id/people', {}, (req) => c.people(param(req, 'id'), req));
  r.get(':id/people', {}, (req) => c.recipients(param(req, 'id'), query(req)));
  r.get(':id/people.csv', { perm: 'crm.lead.export', headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="bulk-message.csv"' } }, (req) => c.export(param(req, 'id')));
  r.get(':id/preview', {}, (req) => c.preview(param(req, 'id')));
  r.post(':id/trial', {}, (req) => c.trial(param(req, 'id'), req.body));
  r.post(':id/start', {}, (req) => c.start(param(req, 'id'), req.body));
  r.post(':id/pause', {}, (req) => c.pause(param(req, 'id')));
  r.post(':id/resume', {}, (req) => c.resume(param(req, 'id')));
  r.post(':id/cancel', {}, (req) => c.cancel(param(req, 'id')));
  r.post(':id/retry', {}, (req) => c.retry(param(req, 'id')));
  r.post(':id/copy', {}, (req) => c.copy(param(req, 'id')));
});
