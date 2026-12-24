import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { checkHuman } from '../../common/bot-guard';
import QRCode from 'qrcode';
import { z } from 'zod';
import { EVENT_KINDS, EVENT_MODES, EVENT_STATUSES, eventReminderStage, REGISTRATION_MESSAGES, registrationState, slugify, zoomMeetingId } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { intakeLead } from '../../common/lead-intake';
import { activity } from '../../common/lead-ops';
import { encrypt, randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { asTenantWith, rateLimit, readConfig } from '../integration-runtime';
import { razorpay } from '../finance/payment-links';
import { cancelTicketCommissions, linkPartner } from '../../common/affiliates';
import { sendDueCertificates } from '../certificates/certificate-core';
import { courseOf, zoomConfig } from '../recordings/recording-core';
import { eventUrl, holdUntil, noteConfirmed, rupees, seatsTaken, ticketMail, ticketUrl } from './event-core';
import { controller, param, query } from '../../http/router';

const MANAGE = 'events.manage', DOOR = 'events.checkin';
const Iso = z.string().datetime({ offset: true }).transform((v) => new Date(v));
const EventInput = z.object({
  title: z.string().trim().min(3).max(140), slug: z.string().trim().max(60).optional(),
  kind: z.enum(Object.keys(EVENT_KINDS) as [string, ...string[]]).default('workshop'), mode: z.enum(Object.keys(EVENT_MODES) as [string, ...string[]]).default('online'),
  description: z.string().trim().max(5000).nullable().optional(), venue: z.string().trim().max(300).nullable().optional(),
  joinUrl: z.string().trim().url().max(500).refine((u) => u.startsWith('https://'), 'The join link must start with https://').nullable().optional().or(z.literal('')),
  startsAt: Iso, endsAt: Iso.nullable().optional(), closesAt: Iso.nullable().optional(),
  capacity: z.number().int().min(1).max(100_000).nullable().optional(), pricePaise: z.number().int().min(0).max(10_000_000).default(0),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), remindAttendees: z.boolean().optional(),
  status: z.enum(Object.keys(EVENT_STATUSES) as [string, ...string[]]).optional(),
  recordingPackageId: z.string().uuid().nullable().optional(), recordingReview: z.boolean().optional(),
});
const Person = z.object({
  name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(8).max(20),
  email: z.string().trim().toLowerCase().email().max(160),
});
const Register = Person.extend({ website: z.string().max(200).optional() });
const WalkIn = Person.extend({ email: z.string().trim().toLowerCase().email().max(160).nullable().optional().or(z.literal('')), paidPaise: z.number().int().min(0).max(10_000_000).optional(), paymentMode: z.enum(['cash', 'upi', 'online', 'other']).optional() });
const MarkPaid = z.object({ paymentMode: z.enum(['cash', 'upi', 'online', 'other']), reference: z.string().trim().max(100).optional() });
const Code = z.object({ code: z.string().trim().min(10).max(500) });

const tokenFrom = (code: string) => code.trim().replace(/[?#].*$/, '').split('/').filter(Boolean).pop() ?? '';
const newTicket = () => { const token = randomToken(24); return { token, tokenHash: sha256(token), tokenEnc: encrypt(token) }; };
type EventRow = NonNullable<Awaited<ReturnType<Tx['event']['findUnique']>>>;
type RegRow = NonNullable<Awaited<ReturnType<Tx['eventRegistration']['findUnique']>>>;

/** What staff see of a registration: never the ticket link or the payment link (they belong to the attendee). */
function staffView(r: RegRow, now = new Date()) {
  return {
    id: r.id, name: r.name, mobile: r.mobile, email: r.email, status: r.status, source: r.source, amountPaise: r.amountPaise, paidAt: r.paidAt, paymentMode: r.paymentMode, paymentRef: r.paymentRef,
    checkedInAt: r.checkedInAt, createdAt: r.createdAt, cancelledAt: r.cancelledAt, leadId: r.leadId, holdActive: r.status === 'pending' && !!r.payExpiresAt && r.payExpiresAt > now,
  };
}

async function gatewayConfig(tx: Tx) {
  const conn = await tx.integrationConnection.findFirst({ where: { key: 'razorpay', workspaceId: null, status: 'active' } });
  return conn ? readConfig(conn.configEncrypted) : null;
}

/** A Razorpay payment link for one ticket, open for the payment hold; the attendee returns to their ticket page. */
async function ticketPayLink(db: DbService, e: EventRow, r: RegRow, token: string) {
  const cfg = await db.tenant(gatewayConfig);
  if (!cfg) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Online payment is not available right now. Please contact the organizer.' });
  const until = holdUntil();
  const made = await razorpay<{ id: string; short_url: string }>(cfg, '/v1/payment_links', {
    amount: e.pricePaise, currency: 'INR', accept_partial: false, description: `Ticket: ${e.title}`.slice(0, 2048), reference_id: `EV-${r.id.slice(0, 8)}-${Date.now().toString(36)}`.slice(0, 40),
    expire_by: Math.floor(until.getTime() / 1000), customer: { name: r.name, ...(r.mobile ? { contact: r.mobile } : {}), ...(r.email ? { email: r.email } : {}) },
    notify: { sms: false, email: false }, reminder_enable: false, callback_url: ticketUrl(ctx().tenant!.slug, token), callback_method: 'get', notes: { ubos_event_registration_id: r.id, event: e.title.slice(0, 200) },
  });
  await db.tenant((tx) => tx.eventRegistration.update({ where: { id: r.id }, data: { payLinkId: made.id, payUrl: made.short_url, payExpiresAt: until } }));
  return made.short_url;
}

/** Workshops, webinars and classes of a business line: registrations, payments and check-in. Archived, never deleted. */
export class EventsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private async find(tx: Tx, id: string) {
    const e = await tx.event.findUnique({ where: { id } });
    if (!e || e.isArchived || e.workspaceId !== auth().workspaceId) throw new NotFoundException({ code: 'EVENT_NOT_FOUND', message: 'Event not found' });
    return e;
  }
  private async reg(tx: Tx, id: string) {
    const r = await tx.eventRegistration.findUnique({ where: { id }, include: { event: true } });
    if (!r || r.event.isArchived || r.event.workspaceId !== auth().workspaceId) throw new NotFoundException({ code: 'REGISTRATION_NOT_FOUND', message: 'Registration not found' });
    return r;
  }
  private async stats(tx: Tx, ids: string[]) {
    const rows = ids.length ? await tx.eventRegistration.findMany({ where: { eventId: { in: ids } }, select: { eventId: true, status: true, checkedInAt: true, paidAt: true, amountPaise: true, payExpiresAt: true } }) : [];
    const now = new Date();
    const out = new Map<string, { registered: number; confirmed: number; pending: number; checkedIn: number; revenuePaise: number }>();
    for (const id of ids) out.set(id, { registered: 0, confirmed: 0, pending: 0, checkedIn: 0, revenuePaise: 0 });
    for (const r of rows) {
      const s = out.get(r.eventId)!;
      if (r.status === 'confirmed') { s.confirmed++; s.registered++; if (r.paidAt) s.revenuePaise += r.amountPaise; }
      if (r.status === 'pending' && r.payExpiresAt && r.payExpiresAt > now) { s.pending++; s.registered++; }
      if (r.checkedInAt && r.status === 'confirmed') s.checkedIn++;
    }
    return out;
  }
  private validate(i: { startsAt?: Date; endsAt?: Date | null; closesAt?: Date | null }) {
    if (i.startsAt && i.endsAt && i.endsAt <= i.startsAt) throw new BadRequestException({ code: 'BAD_TIMES', message: 'The end must be after the start' });
    if (i.startsAt && i.closesAt && i.closesAt > i.startsAt) throw new BadRequestException({ code: 'BAD_TIMES', message: 'Registration must close before the event starts' });
  }

  /** The recording of an online class can go into a course by itself (8.16): that needs the meeting number in the link. */
  private async checkRecording(tx: Tx, ws: string, packageId: string | null | undefined, joinUrl: string | null | undefined) {
    if (!packageId) return;
    if (!(await courseOf(tx, packageId, ws))) throw new BadRequestException({ code: 'PACKAGE_NOT_FOUND', message: 'That course is not in this business line' });
    if (joinUrl && !zoomMeetingId(joinUrl)) throw new BadRequestException({ code: 'NO_MEETING_NUMBER', message: 'For the recording, the join link must be a Zoom link with a meeting number (like https://zoom.us/j/123456789)' });
  }

  options() {
    const ws = auth().workspaceId;
    return this.db.tenant(async (tx) => ({
      courses: ws ? (await tx.package.findMany({ where: { workspaceId: ws, isArchived: false, accessKind: { not: 'none' } }, orderBy: { name: 'asc' }, select: { id: true, name: true } })).map((p) => ({ value: p.id, label: p.name })) : [], zoomConnected: !!(await zoomConfig(tx)),
      kinds: Object.entries(EVENT_KINDS).map(([value, label]) => ({ value, label })), modes: Object.entries(EVENT_MODES).map(([value, label]) => ({ value, label })),
      statuses: Object.entries(EVENT_STATUSES).map(([value, label]) => ({ value, label })), gatewayConnected: !!(await gatewayConfig(tx)), urlBase: eventUrl(ctx().tenant!.slug, ''),
    }));
  }

  list(when?: string) {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const time = when === 'past' ? { startsAt: { lt: now } } : when === 'all' ? {} : { OR: [{ startsAt: { gte: new Date(now.getTime() - 12 * 3_600_000) } }, { endsAt: { gte: now } }] };
      const rows = await tx.event.findMany({ where: { workspaceId: ws, isArchived: false, ...time }, orderBy: { startsAt: when === 'past' ? 'desc' : 'asc' }, take: 300 });
      const st = await this.stats(tx, rows.map((r) => r.id));
      return rows.map((e) => ({ id: e.id, title: e.title, slug: e.slug, kind: e.kind, mode: e.mode, status: e.status, startsAt: e.startsAt, endsAt: e.endsAt, capacity: e.capacity, pricePaise: e.pricePaise, url: eventUrl(ctx().tenant!.slug, e.slug), ...st.get(e.id)! }));
    });
  }

  create(body: unknown) {
    const input = parse(EventInput, body);
    const ws = this.ws();
    this.validate(input);
    return this.db.tenant(async (tx) => {
      await this.checkRecording(tx, ws, input.recordingPackageId, input.joinUrl);
      const base = slugify(input.slug || input.title) || 'event';
      let slug = base;
      for (let i = 2; await tx.event.findFirst({ where: { slug }, select: { id: true } }); i++) slug = `${base.slice(0, 54)}-${i}`;
      const e = await tx.event.create({ data: {
        tenantId: tenantId(), workspaceId: ws, slug, title: input.title, kind: input.kind, mode: input.mode, description: input.description ?? null, venue: input.venue ?? null, joinUrl: input.joinUrl || null,
        startsAt: input.startsAt, endsAt: input.endsAt ?? null, closesAt: input.closesAt ?? null, capacity: input.capacity ?? null, pricePaise: input.pricePaise, brandColor: input.brandColor ?? '#5b3fd6',
        remindAttendees: input.remindAttendees ?? true, status: 'draft', recordingPackageId: input.recordingPackageId ?? null, recordingReview: input.recordingReview ?? false, createdById: auth().userId,
      } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'event', entityId: e.id, action: 'event.created', newValue: { title: e.title, startsAt: e.startsAt, pricePaise: e.pricePaise } });
      return { id: e.id, slug, url: eventUrl(ctx().tenant!.slug, slug) };
    });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const e = await this.find(tx, id);
      const st = (await this.stats(tx, [id])).get(id)!;
      return { ...e, url: eventUrl(ctx().tenant!.slug, e.slug), state: registrationState(e, st.registered), ...st };
    });
  }

  async update(id: string, body: unknown) {
    const input = parsePatch(EventInput.partial(), body);
    const out = await this.db.tenant(async (tx) => {
      const e = await this.find(tx, id);
      const next = { startsAt: input.startsAt ?? e.startsAt, endsAt: input.endsAt === undefined ? e.endsAt : input.endsAt, closesAt: input.closesAt === undefined ? e.closesAt : input.closesAt };
      this.validate(next);
      const price = input.pricePaise ?? e.pricePaise;
      const status = input.status ?? e.status;
      if (status === 'published' && price > 0 && !(await gatewayConfig(tx))) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Connect Razorpay (Integrations → Razorpay) before opening a paid event' });
      if (e.status === 'cancelled' && status !== 'cancelled') throw new BadRequestException({ code: 'EVENT_CANCELLED', message: 'A cancelled event cannot be reopened; make a new one' });
      const course = input.recordingPackageId === undefined ? e.recordingPackageId : input.recordingPackageId;
      if (input.recordingPackageId || (input.joinUrl && course)) await this.checkRecording(tx, e.workspaceId, course, input.joinUrl === undefined ? e.joinUrl : input.joinUrl);
      const data: Prisma.EventUpdateInput = {
        recordingPackageId: input.recordingPackageId, recordingReview: input.recordingReview,
        title: input.title, kind: input.kind, mode: input.mode, description: input.description, venue: input.venue, joinUrl: input.joinUrl === '' ? null : input.joinUrl,
        startsAt: input.startsAt, endsAt: input.endsAt, closesAt: input.closesAt, capacity: input.capacity, pricePaise: input.pricePaise, brandColor: input.brandColor, remindAttendees: input.remindAttendees, status: input.status,
      };
      if (input.slug !== undefined && slugify(input.slug) !== e.slug) {
        const s = slugify(input.slug);
        if (!s || (await tx.event.findFirst({ where: { slug: s, id: { not: id } }, select: { id: true } }))) throw new BadRequestException({ code: 'SLUG_TAKEN', message: 'Another event already uses that address' });
        data.slug = s;
      }
      const saved = await tx.event.update({ where: { id }, data });
      // A new date or time: reminders go out again for the new time.
      if (input.startsAt && input.startsAt.getTime() !== e.startsAt.getTime()) await tx.eventRegistration.updateMany({ where: { eventId: id }, data: { reminderStage: 0 } });
      if (status !== e.status) await this.db.audit(tx, { workspaceId: e.workspaceId, entity: 'event', entityId: id, action: `event.${status}`, newValue: { title: saved.title } });
      const tell = status === 'cancelled' && e.status !== 'cancelled' ? await tx.eventRegistration.findMany({ where: { eventId: id, status: { in: ['confirmed', 'pending'] }, email: { not: null } }, select: { name: true, email: true, paidAt: true } }) : [];
      if (status === 'cancelled' && e.status !== 'cancelled') await cancelTicketCommissions(tx, (await tx.eventRegistration.findMany({ where: { eventId: id, partnerId: { not: null } }, select: { id: true } })).map((r) => r.id), 'The event was cancelled');
      return { saved, tell };
    });
    for (const r of out.tell) {
      await this.mailer.send(r.email!, `Cancelled: ${out.saved.title}`, [`Hello ${r.name},`, '', `We are sorry: ${out.saved.title} has been cancelled.`, r.paidAt ? 'We will contact you about your refund.' : '', '', 'Thank you,', ctx().tenant!.name].filter((l, i, a) => l || a[i - 1]).join('\n')).catch(() => undefined);
    }
    return { ...out.saved, url: eventUrl(ctx().tenant!.slug, out.saved.slug), cancelledNotified: out.tell.length };
  }

  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const e = await this.find(tx, id);
      await tx.event.update({ where: { id }, data: { isArchived: true, status: e.status === 'published' ? 'completed' : e.status } });
      await this.db.audit(tx, { workspaceId: e.workspaceId, entity: 'event', entityId: id, action: 'event.archived', newValue: { title: e.title } });
      return { ok: true };
    });
  }

  registrations(id: string, q?: string) {
    return this.db.tenant(async (tx) => {
      await this.find(tx, id);
      const text = q?.trim() ? { OR: [{ name: { contains: q.trim(), mode: 'insensitive' as const } }, { mobile: { contains: q.trim() } }, { email: { contains: q.trim().toLowerCase() } }] } : {};
      const rows = await tx.eventRegistration.findMany({ where: { eventId: id, ...text }, orderBy: { createdAt: 'desc' }, take: 2000 });
      const now = new Date();
      return rows.filter((r) => r.status !== 'pending' || (r.payExpiresAt && r.payExpiresAt > now) || r.source === 'staff').map((r) => staffView(r, now));
    });
  }

  /** A walk-in or phone registration added by staff: confirmed at once (with any money collected at the door). */
  async addRegistration(id: string, body: unknown) {
    const input = parse(WalkIn, body);
    const made = await this.db.tenant(async (tx) => {
      const e = await this.find(tx, id);
      if (e.status === 'cancelled') throw new BadRequestException({ code: 'EVENT_CANCELLED', message: 'This event was cancelled' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`event:${id}`}))`;
      if (e.capacity !== null && (await seatsTaken(tx, id)) >= e.capacity) throw new BadRequestException({ code: 'EVENT_FULL', message: 'All seats are taken' });
      const lead = await intakeLead(tx, tenantId(), e.workspaceId, { name: input.name, mobile: input.mobile, email: input.email || null, source: 'event', remark: `Registered for ${e.title} (added by staff)` }, 'add_remark', 'event');
      if (lead.errors.length) throw new BadRequestException({ code: 'INVALID_PERSON', message: lead.errors.join('; ') });
      const t = newTicket();
      const r = await tx.eventRegistration.create({ data: {
        tenantId: tenantId(), eventId: id, leadId: lead.leadId, name: input.name, mobile: input.mobile, email: input.email || null, status: 'confirmed', source: 'staff', tokenHash: t.tokenHash, tokenEnc: t.tokenEnc,
        amountPaise: input.paidPaise ?? 0, ...(input.paidPaise ? { paidAt: new Date(), paymentMode: input.paymentMode ?? 'cash' } : {}), createdById: auth().userId,
      } });
      await noteConfirmed(tx, e, r, auth().userId);
      await this.db.audit(tx, { workspaceId: e.workspaceId, entity: 'event_registration', entityId: r.id, action: 'event_registration.added', newValue: { event: e.title, name: r.name, amountPaise: r.amountPaise } });
      return { e, r };
    });
    if (made.r.email) { const m = ticketMail(ctx().tenant!, made.e, made.r); await this.mailer.send(made.r.email, m.subject, m.text).catch(() => undefined); }
    return staffView(made.r);
  }

  /** Check-in by the scanned QR code (the ticket link) or the code under it. */
  scan(id: string, body: unknown) {
    const { code } = parse(Code, body);
    return this.db.tenant(async (tx) => {
      await this.find(tx, id);
      const r = await tx.eventRegistration.findUnique({ where: { tokenHash: sha256(tokenFrom(code)) } });
      if (!r || r.eventId !== id) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'This ticket is not for this event' });
      return this.checkIn(tx, r);
    });
  }

  checkInOne(id: string) {
    return this.db.tenant(async (tx) => this.checkIn(tx, await this.reg(tx, id)));
  }

  private async checkIn(tx: Tx, r: RegRow) {
    if (r.status === 'cancelled') throw new BadRequestException({ code: 'REGISTRATION_CANCELLED', message: `${r.name}'s registration was cancelled` });
    if (r.status !== 'confirmed') throw new BadRequestException({ code: 'NOT_PAID', message: `${r.name} has not paid yet` });
    if (r.checkedInAt) return { ...staffView(r), already: true };
    const done = await tx.eventRegistration.update({ where: { id: r.id }, data: { checkedInAt: new Date(), checkedInById: auth().userId } });
    const e = await tx.event.findUniqueOrThrow({ where: { id: r.eventId } });
    const lead = r.leadId ? await tx.lead.findUnique({ where: { id: r.leadId }, select: { id: true, tenantId: true, workspaceId: true } }) : null;
    if (lead) await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'note', remark: `Attended ${e.title}`, data: { eventId: e.id } }) });
    return { ...staffView(done), already: false };
  }

  cancel(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.reg(tx, id);
      if (r.status === 'cancelled') return staffView(r);
      const done = await tx.eventRegistration.update({ where: { id }, data: { status: 'cancelled', cancelledAt: new Date() } });
      await cancelTicketCommissions(tx, [id], 'The ticket was cancelled');
      await this.db.audit(tx, { workspaceId: r.event.workspaceId, entity: 'event_registration', entityId: id, action: 'event_registration.cancelled', newValue: { event: r.event.title, name: r.name, paid: !!r.paidAt } });
      return staffView(done);
    });
  }

  /** Money collected outside the payment link (cash, UPI at the door): the ticket is confirmed. */
  async markPaid(id: string, body: unknown) {
    const input = parse(MarkPaid, body);
    const out = await this.db.tenant(async (tx) => {
      const r = await this.reg(tx, id);
      if (r.status !== 'pending') throw new BadRequestException({ code: 'NOT_PENDING', message: 'Only an unpaid registration can be marked paid' });
      const done = await tx.eventRegistration.update({ where: { id }, data: { status: 'confirmed', paidAt: new Date(), paymentMode: input.paymentMode, paymentRef: input.reference ?? null, amountPaise: r.event.pricePaise } });
      await noteConfirmed(tx, r.event, done, auth().userId);
      await this.db.audit(tx, { workspaceId: r.event.workspaceId, entity: 'event_registration', entityId: id, action: 'event_registration.marked_paid', newValue: { event: r.event.title, name: r.name, mode: input.paymentMode, amountPaise: done.amountPaise } });
      return { e: r.event, done };
    });
    if (out.done.email) { const m = ticketMail(ctx().tenant!, out.e, out.done); await this.mailer.send(out.done.email, m.subject, m.text).catch(() => undefined); }
    return staffView(out.done);
  }

  /** Emails the ticket again (staff never see the link itself). */
  async resend(id: string) {
    const r = await this.db.tenant((tx) => this.reg(tx, id));
    if (!r.email) throw new BadRequestException({ code: 'NO_EMAIL', message: 'This person has no email address' });
    if (r.status === 'cancelled') throw new BadRequestException({ code: 'REGISTRATION_CANCELLED', message: 'This registration was cancelled' });
    rateLimit(`event-resend:${id}`, 3);
    const m = ticketMail(ctx().tenant!, r.event, r);
    await this.mailer.send(r.email, m.subject, m.text);
    return { ok: true, to: r.email };
  }
}

/** Routes of EventsController (Express). */
export const EventsRoutes = controller({ prefix: 'api/v1', feature: 'module.events', create: (get) => new EventsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('events/options', { perm: DOOR }, () => c.options());
  r.get('events', { perm: DOOR }, (req) => c.list(query(req, 'when')));
  r.post('events', { perm: MANAGE }, (req) => c.create(req.body));
  r.get('events/:id', { perm: DOOR }, (req) => c.one(param(req, 'id')));
  r.patch('events/:id', { perm: MANAGE }, (req) => c.update(param(req, 'id'), req.body));
  r.post('events/:id/archive', { perm: MANAGE, status: 200 }, (req) => c.archive(param(req, 'id')));
  r.get('events/:id/registrations', { perm: DOOR }, (req) => c.registrations(param(req, 'id'), query(req, 'q')));
  r.post('events/:id/registrations', { perm: DOOR }, (req) => c.addRegistration(param(req, 'id'), req.body));
  r.post('events/:id/check-in', { perm: DOOR, status: 200 }, (req) => c.scan(param(req, 'id'), req.body));
  r.post('event-registrations/:id/check-in', { perm: DOOR, status: 200 }, (req) => c.checkInOne(param(req, 'id')));
  r.post('event-registrations/:id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id')));
  r.post('event-registrations/:id/mark-paid', { perm: MANAGE, status: 200 }, (req) => c.markPaid(param(req, 'id'), req.body));
  r.post('event-registrations/:id/resend', { perm: DOOR, status: 200 }, (req) => c.resend(param(req, 'id')));
});

/** The public registration page (/e/<org>/<slug>) and each attendee's ticket page (/e/<org>/t/<token>). */
export class PublicEventsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private publicEvent(e: EventRow, taken: number) {
    const state = registrationState(e, taken);
    return {
      title: e.title, slug: e.slug, kind: e.kind, kindLabel: EVENT_KINDS[e.kind as keyof typeof EVENT_KINDS] ?? e.kind, mode: e.mode, description: e.description, venue: e.mode === 'in_person' ? e.venue : null,
      startsAt: e.startsAt, endsAt: e.endsAt, pricePaise: e.pricePaise, brandColor: e.brandColor, state, message: state === 'open' ? null : REGISTRATION_MESSAGES[state],
      recorded: e.mode === 'online' && !!e.recordingPackageId, // people are told before they join
      seatsLeft: e.capacity === null ? null : Math.max(0, e.capacity - taken),
    };
  }

  page(org: string, slug: string) {
    return asTenantWith('module.events', this.db, org, (t) => this.db.tenant(async (tx) => {
      const e = await tx.event.findFirst({ where: { slug, isArchived: false, status: { not: 'draft' } } });
      if (!e) throw new NotFoundException({ code: 'EVENT_NOT_FOUND', message: 'This event is not available' });
      return { organization: t.name, ...this.publicEvent(e, await seatsTaken(tx, e.id)) };
    }));
  }

  register(org: string, slug: string, body: unknown, ip: string) {
    const input = parse(Register, body);
    return asTenantWith('module.events', this.db, org, async (t) => {
      rateLimit(`event-reg:${t.id}:${slug}:${ip}`, 10);
      if (input.website || (await checkHuman(body, ip, `event:${t.id}`)) === 'bot') return { ok: true, message: 'Thank you' }; // a bot: hidden field filled or sent too fast
      const step = await this.db.tenant(async (tx) => {
        const e = await tx.event.findFirst({ where: { slug, isArchived: false, status: { not: 'draft' } } });
        if (!e) throw new NotFoundException({ code: 'EVENT_NOT_FOUND', message: 'This event is not available' });
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`event:${e.id}`}))`;
        const now = new Date();
        const mine = await tx.eventRegistration.findFirst({ where: { eventId: e.id, status: { in: ['confirmed', 'pending'] }, OR: [{ mobile: input.mobile }, { email: input.email }] }, orderBy: { createdAt: 'desc' } });
        if (mine && (mine.status === 'confirmed' || (mine.payExpiresAt && mine.payExpiresAt > now))) return { kind: 'again' as const, e, r: mine };
        const state = registrationState(e, await seatsTaken(tx, e.id, now, mine?.id));
        if (state !== 'open') throw new BadRequestException({ code: `EVENT_${state.toUpperCase()}`, message: REGISTRATION_MESSAGES[state] });
        if (e.pricePaise > 0 && !(await gatewayConfig(tx))) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Online payment is not available right now. Please contact the organizer.' });
        const lead = await intakeLead(tx, t.id, e.workspaceId, { name: input.name, mobile: input.mobile, email: input.email, source: 'event', remark: `Registered for ${e.title}` }, 'add_remark', 'event');
        if (lead.errors.length) throw new BadRequestException({ code: 'INVALID_DETAILS', message: lead.errors.join('; ') });
        if (mine) await tx.eventRegistration.update({ where: { id: mine.id }, data: { status: 'cancelled', cancelledAt: now } }); // an unpaid one whose hold ran out
        const partner = await linkPartner(tx, e.workspaceId, { customerId: lead.customerId, mobile: input.mobile, email: input.email });
        const tk = newTicket();
        const free = e.pricePaise === 0;
        const r = await tx.eventRegistration.create({ data: {
          tenantId: t.id, eventId: e.id, leadId: lead.leadId, partnerId: partner?.id ?? null, name: input.name, mobile: input.mobile, email: input.email, status: free ? 'confirmed' : 'pending', amountPaise: e.pricePaise,
          tokenHash: tk.tokenHash, tokenEnc: tk.tokenEnc, ...(free ? {} : { payExpiresAt: holdUntil() }),
        } });
        if (free) await noteConfirmed(tx, e, r, null);
        return { kind: 'new' as const, e, r, token: tk.token };
      });
      if (step.kind === 'again') {
        const m = ticketMail(t, step.e, step.r);
        if (step.r.email) await this.mailer.send(step.r.email, m.subject, m.text).catch(() => undefined);
        return { ok: true, already: true, message: `You are already registered. We have emailed your ticket to ${step.r.email ?? 'you'} again.` };
      }
      let payUrl: string | null = null;
      if (step.r.status === 'pending') {
        payUrl = await ticketPayLink(this.db, step.e, step.r, step.token).catch(async (err) => {
          await this.db.tenant((tx) => tx.eventRegistration.update({ where: { id: step.r.id }, data: { status: 'cancelled', cancelledAt: new Date() } }));
          throw err;
        });
      }
      const m = ticketMail(t, step.e, { ...step.r });
      await this.mailer.send(step.r.email!, m.subject, m.text).catch(() => undefined);
      return { ok: true, ticketUrl: ticketUrl(t.slug, step.token), payUrl, message: payUrl ? `Pay ${rupees(step.e.pricePaise)} to confirm your seat.` : 'You are registered. Your ticket is on its way to your email.' };
    });
  }

  ticket(org: string, token: string) {
    return asTenantWith('module.events', this.db, org, (t) => this.db.tenant(async (tx) => {
      const r = await tx.eventRegistration.findUnique({ where: { tokenHash: sha256(token) }, include: { event: true } });
      if (!r) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
      const e = r.event, now = new Date();
      const holding = r.status === 'pending' && !!r.payExpiresAt && r.payExpiresAt > now;
      const confirmed = r.status === 'confirmed';
      const over = (e.endsAt ?? new Date(e.startsAt.getTime() + 3 * 3_600_000)) < now;
      return {
        organization: t.name, event: this.publicEvent(e, await seatsTaken(tx, e.id)), name: r.name, status: holding || confirmed ? r.status : r.status === 'pending' ? 'expired' : r.status,
        amountPaise: r.amountPaise, paidAt: r.paidAt, checkedInAt: r.checkedInAt, code: token.slice(-8).toUpperCase(),
        qrSvg: confirmed && e.status !== 'cancelled' ? await QRCode.toString(ticketUrl(t.slug, token), { type: 'svg', margin: 1, width: 220 }) : null,
        joinUrl: confirmed && e.mode === 'online' && e.status !== 'cancelled' && !over ? e.joinUrl : null, payUrl: holding ? r.payUrl : null,
      };
    }));
  }

  /** An unpaid ticket whose payment window ran out: a new payment link, if a seat is still free. */
  pay(org: string, token: string, ip: string) {
    return asTenantWith('module.events', this.db, org, async (t) => {
      rateLimit(`event-pay:${t.id}:${ip}`, 5);
      const { e, r } = await this.db.tenant(async (tx) => {
        const r = await tx.eventRegistration.findUnique({ where: { tokenHash: sha256(token) }, include: { event: true } });
        if (!r) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
        if (r.status !== 'pending') throw new BadRequestException({ code: 'NOT_PENDING', message: r.status === 'confirmed' ? 'This ticket is already paid' : 'This registration was cancelled' });
        if (r.payExpiresAt && r.payExpiresAt > new Date() && r.payUrl) return { e: r.event, r, open: true };
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`event:${r.eventId}`}))`;
        const state = registrationState(r.event, await seatsTaken(tx, r.eventId, new Date(), r.id));
        if (state !== 'open') throw new BadRequestException({ code: `EVENT_${state.toUpperCase()}`, message: REGISTRATION_MESSAGES[state] });
        await tx.eventRegistration.update({ where: { id: r.id }, data: { payExpiresAt: holdUntil() } });
        return { e: r.event, r };
      });
      if (r.payExpiresAt && r.payExpiresAt > new Date() && r.payUrl) return { payUrl: r.payUrl };
      return { payUrl: await ticketPayLink(this.db, e, r, token) };
    });
  }
}

/** Routes of PublicEventsController (Express). */
export const PublicEventsRoutes = controller({ prefix: 'public/events', create: (get) => new PublicEventsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get(':org/:slug', {}, (req) => c.page(param(req, 'org'), param(req, 'slug')));
  r.post(':org/:slug/register', { status: 200 }, (req) => c.register(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
  r.get(':org/t/:token', {}, (req) => c.ticket(param(req, 'org'), param(req, 'token')));
  r.post(':org/t/:token/pay', { status: 200 }, (req) => c.pay(param(req, 'org'), param(req, 'token'), req.ip as string));
});

/** Emails each confirmed attendee a day before and an hour before (once each), with their ticket and join link. */
export class EventReminders {
  constructor(private db: DbService, private mailer: Mailer) {}

  async run(org: { slug: string; name: string }) {
    await sendDueCertificates(this.db, this.mailer, org);
    const now = new Date();
    const rows = await this.db.tenant((tx) => tx.eventRegistration.findMany({
      where: { status: 'confirmed', reminderStage: { lt: 2 }, email: { not: null }, event: { status: 'published', isArchived: false, remindAttendees: true, startsAt: { gt: now, lte: new Date(now.getTime() + 86_400_000) } } },
      include: { event: true }, take: 2000,
    }));
    let sent = 0;
    for (const r of rows) {
      const stage = eventReminderStage(r.event.startsAt, now);
      if (stage <= r.reminderStage || stage === 3) continue;
      const claimed = await this.db.tenant((tx) => tx.eventRegistration.updateMany({ where: { id: r.id, reminderStage: r.reminderStage }, data: { reminderStage: stage } }));
      if (!claimed.count) continue;
      const m = ticketMail(org, r.event, r, stage === 2 ? 'Starting in an hour: ' : 'Reminder: ');
      await this.mailer.send(r.email!, m.subject, m.text).catch(() => undefined);
      sent++;
    }
    return sent;
  }
}
