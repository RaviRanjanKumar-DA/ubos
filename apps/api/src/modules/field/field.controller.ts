import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  cleanRoute, dutyOverdue, FIELD_OUTCOMES, FIELD_PURPOSES, fieldSummary, istDate, istDayStart, istWeekday, MAX_ACCURACY_M, MAX_VOICE_BYTES,
  minutesBetween, PING_INTERVAL_SEC, PING_MIN_GAP_SEC, placeCheck, routeKm, distanceM, WEEKDAYS,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { visibleUserIds } from '../../common/people';
import { intakeLead } from '../../common/lead-intake';
import { activity, addLeadFollowUp, syncNextFollowUp } from '../../common/lead-ops';
import { storage } from '../../common/storage';
import { randomToken } from '../../auth/crypto';
import { controller, param, query } from '../../http/router';

const WORK = 'field.work', MANAGE = 'field.manage';
const Lat = z.number().min(-90).max(90), Lng = z.number().min(-180).max(180);
const Where = z.object({ lat: Lat.optional(), lng: Lng.optional(), accuracyM: z.number().min(0).max(100_000).optional() });
const Point = z.object({ lat: Lat, lng: Lng, accuracyM: z.number().min(0).max(100_000).optional(), at: z.string().datetime({ offset: true }).optional() });
const Pings = z.union([Point.transform((p) => [p]), z.object({ points: z.array(Point).min(1).max(100) }).transform((b) => b.points)]);
const CheckIn = Where.extend({
  leadId: z.string().uuid().optional(),
  newLead: z.object({ name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(8).max(20), city: z.string().trim().max(80).optional() }).optional(),
  purpose: z.enum(Object.keys(FIELD_PURPOSES) as [string, ...string[]]).default('sales'),
  beatStopId: z.string().uuid().optional(),
}).refine((v) => !!v.leadId !== !!v.newLead, 'Choose a customer, or add a new one');
const CheckOut = Where.extend({
  outcome: z.enum(Object.keys(FIELD_OUTCOMES) as [string, ...string[]]),
  notes: z.string().trim().max(4000).optional(),
  nextFollowUpAt: z.string().datetime({ offset: true }).transform((v) => new Date(v)).optional(),
});
const PlaceInput = z.object({ lat: Lat, lng: Lng, address: z.string().trim().max(300).nullable().optional() });
const Stop = z.object({ leadId: z.string().uuid(), note: z.string().trim().max(300).nullable().optional() });
const BeatInput = z.object({
  name: z.string().trim().min(2).max(100), assigneeId: z.string().uuid(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).transform((d) => [...new Set(d)].sort()),
  notes: z.string().trim().max(1000).nullable().optional(), stops: z.array(Stop).max(60).default([]),
});
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Range = z.object({ from: Day.optional(), to: Day.optional(), userId: z.string().uuid().optional(), format: z.enum(['json', 'csv']).default('json') });
const Near = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180), km: z.coerce.number().min(0.1).max(50).default(5) });

const nextDay = (d: string) => istDate(new Date(istDayStart(d).getTime() + 36 * 3600_000));
function days(from: string, to: string) { const out: string[] = []; for (let d = from; d <= to && out.length < 62; d = nextDay(d)) out.push(d); return out; }
const voiceKey = (visitId: string) => `${tenantId()}/field/${visitId}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;

function readBody(req: Request, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) { reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Voice notes can be up to 10 MB' })); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

/** Ends a duty: stores the route length and closes a visit left open. */
async function endDuty(tx: Tx, duty: { id: string; userId: string; startedAt: Date }, at: Date, by: 'user' | 'system', where?: { lat?: number; lng?: number }) {
  const pings = await tx.fieldPing.findMany({ where: { dutyId: duty.id }, select: { lat: true, lng: true, at: true, accuracyM: true } });
  const km = routeKm(pings);
  await tx.fieldDuty.update({ where: { id: duty.id }, data: { endedAt: at, endedBy: by, km, endLat: where?.lat ?? null, endLng: where?.lng ?? null } });
  if (by === 'system') {
    for (const v of await tx.fieldVisit.findMany({ where: { userId: duty.userId, checkOutAt: null } })) {
      await tx.fieldVisit.update({ where: { id: v.id }, data: { checkOutAt: v.checkInAt > at ? v.checkInAt : at, notes: 'Closed by the system: the duty was left on.' } });
    }
  }
  return km;
}

/** The scheduler closes duty left on too long (forgot to check out), so location stops being recorded. */
export async function closeOverdueDuties(db: DbService) {
  return db.tenant(async (tx) => {
    const open = await tx.fieldDuty.findMany({ where: { endedAt: null }, take: 500 });
    let closed = 0;
    for (const d of open) {
      if (!dutyOverdue(d.startedAt)) continue;
      // Ends at the last sign of work: the last fix or the last check-in, else an hour after the start.
      const last = await tx.fieldPing.findFirst({ where: { dutyId: d.id }, orderBy: { at: 'desc' } });
      const lastIn = await tx.fieldVisit.findFirst({ where: { dutyId: d.id }, orderBy: { checkInAt: 'desc' } });
      const at = new Date(Math.max(last?.at.getTime() ?? 0, lastIn?.checkInAt.getTime() ?? 0, d.startedAt.getTime() + 3600_000));
      await endDuty(tx, d, at, 'system');
      closed++;
    }
    return closed;
  });
}

/**
 * Field sales: duty days (location only while on duty), visits with check-in and check-out, customer places,
 * nearby customers, beat plans and the field report. The Android app uses the same endpoints.
 */
export class FieldController {
  constructor(private db: DbService) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private wsFilter() { const a = auth(); return a.workspaceId ? a.workspaceId : { in: a.accessibleWorkspaceIds }; }
  /** People whose field work the viewer may see (own scope → just themselves). */
  private async people(tx: Tx) { return visibleUserIds(tx, WORK); }
  private async canSee(tx: Tx, userId: string) { const ids = await this.people(tx); if (ids && !ids.includes(userId)) throw new ForbiddenException({ code: 'NOT_YOUR_TEAM', message: 'You can only see your own field work' }); }
  private async lead(tx: Tx, id: string) {
    const l = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id, workspaceId: this.ws() }] }, include: { customer: { select: { id: true, name: true, mobile: true, city: true } } } });
    if (!l) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Customer not found in this business line' });
    return l;
  }
  private async openDuty(tx: Tx) { return tx.fieldDuty.findFirst({ where: { userId: auth().userId, endedAt: null } }); }
  private async myVisit(tx: Tx, id: string) {
    const v = await tx.fieldVisit.findFirst({ where: { id, userId: auth().userId } });
    if (!v) throw new NotFoundException({ code: 'VISIT_NOT_FOUND', message: 'Visit not found' });
    return v;
  }
  private async names(tx: Tx, ids: string[]) {
    const rows = await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(rows.map((u) => [u.id, u.name]));
  }
  private async visitRows(tx: Tx, where: Prisma.FieldVisitWhereInput, take = 300) {
    const rows = await tx.fieldVisit.findMany({ where, orderBy: { checkInAt: 'desc' }, take });
    const leads = await tx.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId) } }, select: { id: true, customer: { select: { name: true, mobile: true, city: true } } } });
    const lm = new Map(leads.map((l) => [l.id, l.customer]));
    const nm = await this.names(tx, rows.map((r) => r.userId));
    return rows.map((r) => ({
      id: r.id, userId: r.userId, userName: nm.get(r.userId) ?? '—', leadId: r.leadId, customer: lm.get(r.leadId) ?? null, purpose: r.purpose, outcome: r.outcome, notes: r.notes,
      checkInAt: r.checkInAt, checkOutAt: r.checkOutAt, minutes: minutesBetween(r.checkInAt, r.checkOutAt), placeState: r.placeState, placeMetres: r.placeMetres,
      inLat: r.inLat, inLng: r.inLng, hasVoice: !!r.voiceKey && r.voiceBytes > 0, beatStopId: r.beatStopId, nextFollowUpAt: r.nextFollowUpAt,
    }));
  }
  /** Today's stops for one person: beats on today's weekday, with the visit made to each. */
  private async todayStops(tx: Tx, userId: string, ws: string, now = new Date()) {
    const beats = await tx.beatPlan.findMany({ where: { workspaceId: ws, assigneeId: userId, isArchived: false, weekdays: { has: istWeekday(now) } }, include: { stops: { where: { removedAt: null }, orderBy: { position: 'asc' } } } });
    const stops = beats.flatMap((b) => b.stops.map((s) => ({ ...s, beatName: b.name })));
    const leads = await tx.lead.findMany({ where: { id: { in: stops.map((s) => s.leadId) } }, select: { id: true, customerId: true, customer: { select: { name: true, mobile: true, city: true } } } });
    const lm = new Map(leads.map((l) => [l.id, l]));
    const places = await tx.fieldPlace.findMany({ where: { customerId: { in: leads.map((l) => l.customerId) } } });
    const pm = new Map(places.map((p) => [p.customerId, p]));
    const visits = await tx.fieldVisit.findMany({ where: { userId, checkInAt: { gte: istDayStart(istDate(now)) }, leadId: { in: stops.map((s) => s.leadId) } }, select: { id: true, leadId: true, checkOutAt: true, outcome: true } });
    return stops.map((s) => {
      const l = lm.get(s.leadId), p = l ? pm.get(l.customerId) : undefined, v = visits.find((x) => x.leadId === s.leadId);
      return { stopId: s.id, beatName: s.beatName, leadId: s.leadId, note: s.note, customer: l?.customer ?? null, place: p ? { lat: p.lat, lng: p.lng, address: p.address } : null, visit: v ? { id: v.id, done: !!v.checkOutAt, outcome: v.outcome } : null };
    });
  }

  // ── My day ──

  me() {
    return this.db.tenant(async (tx) => {
      const a = auth(), now = new Date(), today = istDate(now);
      const duty = await this.openDuty(tx);
      const pings = duty ? await tx.fieldPing.findMany({ where: { dutyId: duty.id }, select: { lat: true, lng: true, at: true, accuracyM: true }, orderBy: { at: 'asc' } }) : [];
      const open = await tx.fieldVisit.findFirst({ where: { userId: a.userId, checkOutAt: null } });
      const visits = await this.visitRows(tx, { userId: a.userId, checkInAt: { gte: istDayStart(today) } }, 100);
      const stops = a.workspaceId ? await this.todayStops(tx, a.userId, a.workspaceId, now) : [];
      return {
        today, pingIntervalSec: PING_INTERVAL_SEC, purposes: FIELD_PURPOSES, outcomes: FIELD_OUTCOMES, canManage: !!a.permissions[MANAGE],
        duty: duty ? { id: duty.id, startedAt: duty.startedAt, km: routeKm(pings), lastFix: pings[pings.length - 1] ?? null, fixes: pings.length } : null,
        openVisit: open ? visits.find((v) => v.id === open.id) ?? (await this.visitRows(tx, { id: open.id }, 1))[0] : null,
        visits, stops,
      };
    });
  }

  startDuty(body: unknown) {
    const w = parse(Where, body ?? {});
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      if (await this.openDuty(tx)) throw new ConflictException({ code: 'ON_DUTY', message: 'You are already on duty' });
      const now = new Date();
      const d = await tx.fieldDuty.create({ data: { tenantId: tenantId(), workspaceId: ws, userId: auth().userId, day: istDate(now), startedAt: now, startLat: w.lat ?? null, startLng: w.lng ?? null } });
      if (w.lat !== undefined && w.lng !== undefined && (w.accuracyM ?? 0) <= MAX_ACCURACY_M) await tx.fieldPing.create({ data: { tenantId: tenantId(), dutyId: d.id, userId: d.userId, at: now, lat: w.lat, lng: w.lng, accuracyM: w.accuracyM ?? null } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'field_duty', entityId: d.id, action: 'field.duty_started', newValue: { day: d.day } });
      return { id: d.id, startedAt: d.startedAt };
    });
  }

  stopDuty(body: unknown) {
    const w = parse(Where, body ?? {});
    return this.db.tenant(async (tx) => {
      const d = await this.openDuty(tx);
      if (!d) throw new ConflictException({ code: 'NOT_ON_DUTY', message: 'You are not on duty' });
      if (await tx.fieldVisit.findFirst({ where: { userId: d.userId, checkOutAt: null } })) throw new ConflictException({ code: 'VISIT_OPEN', message: 'Check out of your visit first' });
      const now = new Date();
      if (w.lat !== undefined && w.lng !== undefined && (w.accuracyM ?? 0) <= MAX_ACCURACY_M) await tx.fieldPing.create({ data: { tenantId: tenantId(), dutyId: d.id, userId: d.userId, at: now, lat: w.lat, lng: w.lng, accuracyM: w.accuracyM ?? null } });
      const km = await endDuty(tx, d, now, 'user', w);
      await this.db.audit(tx, { workspaceId: d.workspaceId, entity: 'field_duty', entityId: d.id, action: 'field.duty_ended', newValue: { km, minutes: minutesBetween(d.startedAt, now) } });
      return { km, minutes: minutesBetween(d.startedAt, now) };
    });
  }

  /** Location while on duty, one fix or a batch the phone kept while offline. Refused when not on duty. */
  ping(body: unknown) {
    const points = parse(Pings, body);
    return this.db.tenant(async (tx) => {
      const d = await this.openDuty(tx);
      if (!d) throw new ConflictException({ code: 'NOT_ON_DUTY', message: 'Location is recorded only while you are on duty' });
      const now = new Date();
      let last = (await tx.fieldPing.findFirst({ where: { dutyId: d.id }, orderBy: { at: 'desc' }, select: { at: true } }))?.at ?? null;
      let kept = 0;
      for (const p of points.map((x) => ({ ...x, at: x.at ? new Date(x.at) : now })).sort((a, b) => a.at.getTime() - b.at.getTime())) {
        if (p.at < d.startedAt || p.at.getTime() > now.getTime() + 60_000 || (p.accuracyM ?? 0) > MAX_ACCURACY_M) continue;
        if (last && (p.at.getTime() - last.getTime()) / 1000 < PING_MIN_GAP_SEC) continue;
        await tx.fieldPing.create({ data: { tenantId: tenantId(), dutyId: d.id, userId: d.userId, at: p.at, lat: p.lat, lng: p.lng, accuracyM: p.accuracyM ?? null } });
        last = p.at; kept++;
      }
      return { kept, nextInSec: PING_INTERVAL_SEC };
    });
  }

  // ── Visits ──

  checkIn(body: unknown) {
    const input = parse(CheckIn, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const duty = await this.openDuty(tx);
      if (!duty) throw new ConflictException({ code: 'NOT_ON_DUTY', message: 'Start your duty before checking in' });
      if (await tx.fieldVisit.findFirst({ where: { userId: me, checkOutAt: null } })) throw new ConflictException({ code: 'VISIT_OPEN', message: 'Check out of your current visit first' });
      let leadId = input.leadId;
      if (input.newLead) {
        const r = await intakeLead(tx, tenantId(), ws, { name: input.newLead.name, mobile: input.newLead.mobile, city: input.newLead.city ?? null, source: 'field_visit', remark: 'Added during a field visit' }, 'add_remark', 'field');
        if (!r.leadId) throw new BadRequestException({ code: 'LEAD_REJECTED', message: r.errors[0] ?? 'This customer could not be added' });
        leadId = r.leadId;
      }
      const lead = await this.lead(tx, leadId!);
      if (input.beatStopId) {
        const stop = await tx.beatStop.findFirst({ where: { id: input.beatStopId, leadId: lead.id, removedAt: null, beat: { assigneeId: me, isArchived: false } } });
        if (!stop) throw new BadRequestException({ code: 'STOP_NOT_FOUND', message: 'This stop is not on your beat' });
      }
      const at = input.lat !== undefined && input.lng !== undefined && (input.accuracyM ?? 0) <= MAX_ACCURACY_M ? { lat: input.lat, lng: input.lng } : null;
      const place = await tx.fieldPlace.findUnique({ where: { tenantId_customerId: { tenantId: tenantId(), customerId: lead.customerId } } });
      const check = placeCheck(place, at);
      const now = new Date();
      const v = await tx.fieldVisit.create({ data: {
        tenantId: tenantId(), workspaceId: ws, userId: me, leadId: lead.id, customerId: lead.customerId, dutyId: duty.id, beatStopId: input.beatStopId ?? null, purpose: input.purpose,
        checkInAt: now, inLat: at?.lat ?? null, inLng: at?.lng ?? null, inAccuracyM: at ? input.accuracyM ?? null : null, placeState: check.state, placeMetres: check.metres,
      } });
      // The first check-in with a good fix becomes the customer's place.
      if (!place && at && (input.accuracyM ?? 0) <= 100) await tx.fieldPlace.create({ data: { tenantId: tenantId(), customerId: lead.customerId, lat: at.lat, lng: at.lng, source: 'visit', setById: me } });
      if (at) await tx.fieldPing.create({ data: { tenantId: tenantId(), dutyId: duty.id, userId: me, at: now, lat: at.lat, lng: at.lng, accuracyM: input.accuracyM ?? null } });
      await tx.leadActivity.create({ data: activity(lead, me, { type: 'visit', remark: `Checked in for a visit (${FIELD_PURPOSES[input.purpose as keyof typeof FIELD_PURPOSES]})${check.state === 'away' ? `, ${check.metres} m from the saved place` : ''}`, data: { visitId: v.id } }) });
      await tx.lead.update({ where: { id: lead.id }, data: { lastActivityAt: now } });
      return { id: v.id, leadId: lead.id, customer: lead.customer, placeState: check.state, placeMetres: check.metres, checkInAt: now };
    });
  }

  checkOut(id: string, body: unknown) {
    const input = parse(CheckOut, body);
    if (input.nextFollowUpAt && input.nextFollowUpAt.getTime() < Date.now() - 60_000) throw new BadRequestException({ code: 'PAST_FOLLOW_UP', message: 'Choose a follow-up time in the future' });
    return this.db.tenant(async (tx) => {
      const v = await this.myVisit(tx, id);
      if (v.checkOutAt) throw new ConflictException({ code: 'ALREADY_OUT', message: 'You already checked out of this visit' });
      const now = new Date();
      await tx.fieldVisit.update({ where: { id }, data: { checkOutAt: now, outLat: input.lat ?? null, outLng: input.lng ?? null, outcome: input.outcome, notes: input.notes ?? null, nextFollowUpAt: input.nextFollowUpAt ?? null } });
      const lead = await tx.lead.findUnique({ where: { id: v.leadId } });
      if (lead) {
        const mins = minutesBetween(v.checkInAt, now);
        await tx.leadActivity.create({ data: activity(lead, v.userId, { type: 'visit', remark: `Visit: ${FIELD_OUTCOMES[input.outcome as keyof typeof FIELD_OUTCOMES]} (${mins} min)${input.notes ? `. ${input.notes}` : ''}`, data: { visitId: id, outcome: input.outcome } }) });
        if (input.nextFollowUpAt) {
          await addLeadFollowUp(tx, lead, v.userId, input.nextFollowUpAt, `After visit: ${input.notes ?? FIELD_OUTCOMES[input.outcome as keyof typeof FIELD_OUTCOMES]}`.slice(0, 500));
          await syncNextFollowUp(tx, lead.id);
        }
        await tx.lead.update({ where: { id: lead.id }, data: { lastActivityAt: now } });
      }
      return { id, minutes: minutesBetween(v.checkInAt, now) };
    });
  }

  /** A short voice note recorded at the visit (audio, up to 10 MB, within a day of the check-in). Stored encrypted. */
  async voice(id: string, secQ: string | undefined, req: Request) {
    const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('audio/')) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Send an audio recording' });
    const v = await this.db.tenant((tx) => this.myVisit(tx, id));
    if (Date.now() - v.checkInAt.getTime() > 86_400_000) throw new BadRequestException({ code: 'TOO_LATE', message: 'Voice notes can be added on the day of the visit' });
    const data = await readBody(req, MAX_VOICE_BYTES);
    if (data.length < 200) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'The recording is empty' });
    const key = voiceKey(id);
    await storage.put(key, data);
    const sec = Number(secQ);
    return this.db.tenant(async (tx) => {
      await tx.fieldVisit.update({ where: { id }, data: { voiceKey: key, voiceMime: type, voiceBytes: data.length, voiceSec: Number.isFinite(sec) && sec > 0 ? Math.round(Math.min(sec, 3600)) : null } });
      if (v.voiceKey) await storage.remove(v.voiceKey).catch(() => undefined); // replaced by the new recording
      return { ok: true, bytes: data.length };
    });
  }

  async playVoice(id: string, res: Response) {
    const v = await this.db.tenant(async (tx) => {
      const row = await tx.fieldVisit.findFirst({ where: { id, workspaceId: this.wsFilter() } });
      if (!row?.voiceKey) throw new NotFoundException({ code: 'NO_VOICE', message: 'This visit has no voice note' });
      await this.canSee(tx, row.userId);
      return row;
    });
    const data = await storage.get(v.voiceKey!);
    res.setHeader('Content-Type', v.voiceMime ?? 'audio/webm');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(data);
  }

  /** Saves where the customer is from this visit's check-in location. Moving a place already saved needs the manage permission. */
  savePlace(id: string) {
    return this.db.tenant(async (tx) => {
      const v = await this.myVisit(tx, id);
      if (v.inLat === null || v.inLng === null) throw new BadRequestException({ code: 'NO_LOCATION', message: 'This check-in has no location' });
      const had = await tx.fieldPlace.findUnique({ where: { tenantId_customerId: { tenantId: tenantId(), customerId: v.customerId } } });
      if (had && !auth().permissions[MANAGE]) throw new ForbiddenException({ code: 'PLACE_EXISTS', message: 'This customer already has a saved place. Ask your manager to move it.' });
      const data = { lat: v.inLat, lng: v.inLng, source: 'visit', setById: v.userId };
      await tx.fieldPlace.upsert({ where: { tenantId_customerId: { tenantId: tenantId(), customerId: v.customerId } }, create: { tenantId: tenantId(), customerId: v.customerId, ...data }, update: data });
      await this.db.audit(tx, { workspaceId: v.workspaceId, entity: 'customer', entityId: v.customerId, action: 'field.place_set', newValue: { from: 'visit' } });
      return { ok: true };
    });
  }

  visits(q: unknown) {
    const r = parse(Range, q);
    const to = r.to ?? istDate(new Date()), from = r.from ?? to;
    return this.db.tenant(async (tx) => {
      const ids = await this.people(tx);
      if (r.userId) await this.canSee(tx, r.userId);
      return this.visitRows(tx, {
        workspaceId: this.wsFilter(), checkInAt: { gte: istDayStart(from), lt: istDayStart(nextDay(to)) },
        ...(r.userId ? { userId: r.userId } : ids ? { userId: { in: ids } } : {}),
      }, 500);
    });
  }

  // ── Team, routes, places ──

  /** Who is on duty now, where they last were, and today's numbers. */
  team() {
    return this.db.tenant(async (tx) => {
      const ids = await this.people(tx), today = istDate(new Date());
      const duties = await tx.fieldDuty.findMany({ where: { workspaceId: this.wsFilter(), day: today, ...(ids ? { userId: { in: ids } } : {}) }, include: { pings: { orderBy: { at: 'asc' }, select: { lat: true, lng: true, at: true, accuracyM: true } } } });
      const visits = await tx.fieldVisit.findMany({ where: { workspaceId: this.wsFilter(), checkInAt: { gte: istDayStart(today) }, ...(ids ? { userId: { in: ids } } : {}) }, select: { userId: true, checkOutAt: true } });
      const users = [...new Set([...duties.map((d) => d.userId), ...visits.map((v) => v.userId)])];
      const nm = await this.names(tx, users);
      return users.map((u) => {
        const mine = duties.filter((d) => d.userId === u), fixes = mine.flatMap((d) => d.pings), last = fixes[fixes.length - 1] ?? null;
        return { userId: u, name: nm.get(u) ?? '—', onDuty: mine.some((d) => !d.endedAt), km: routeKm(fixes), visits: visits.filter((v) => v.userId === u).length, inVisit: visits.some((v) => v.userId === u && !v.checkOutAt), last };
      }).sort((a, b) => Number(b.onDuty) - Number(a.onDuty) || a.name.localeCompare(b.name));
    });
  }

  /** One person's route for a day: cleaned fixes, duty times and visit points. */
  route(userId: string | undefined, day: string | undefined) {
    const who = userId ?? auth().userId, d = parse(Day.default(istDate(new Date())), day);
    return this.db.tenant(async (tx) => {
      await this.canSee(tx, who);
      const duties = await tx.fieldDuty.findMany({ where: { userId: who, day: d, workspaceId: this.wsFilter() }, orderBy: { startedAt: 'asc' }, include: { pings: { select: { lat: true, lng: true, at: true, accuracyM: true } } } });
      const fixes = cleanRoute(duties.flatMap((x) => x.pings));
      const visits = await this.visitRows(tx, { userId: who, workspaceId: this.wsFilter(), checkInAt: { gte: istDayStart(d), lt: istDayStart(nextDay(d)) } }, 100);
      return {
        day: d, userId: who, name: (await this.names(tx, [who])).get(who) ?? '—', km: routeKm(fixes),
        duties: duties.map((x) => ({ id: x.id, startedAt: x.startedAt, endedAt: x.endedAt, endedBy: x.endedBy })),
        points: fixes.map((f) => ({ lat: f.lat, lng: f.lng, at: f.at })), visits: visits.reverse(),
      };
    });
  }

  /** Customers with a saved place near a point (the field person's location), closest first. */
  nearby(q: unknown) {
    const n = parse(Near, q);
    return this.db.tenant(async (tx) => {
      const dLat = n.km / 111, dLng = n.km / (111 * Math.max(0.1, Math.cos((n.lat * Math.PI) / 180)));
      const places = await tx.fieldPlace.findMany({ where: { lat: { gte: n.lat - dLat, lte: n.lat + dLat }, lng: { gte: n.lng - dLng, lte: n.lng + dLng } }, take: 2000 });
      const leads = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { customerId: { in: places.map((p) => p.customerId) }, workspaceId: this.wsFilter() }] }, select: { id: true, customerId: true, ownerId: true, nextFollowUpAt: true, stageId: true, customer: { select: { name: true, mobile: true, city: true } } }, take: 2000 });
      const pm = new Map(places.map((p) => [p.customerId, p]));
      const stages = new Map((await tx.leadStage.findMany({ where: { id: { in: [...new Set(leads.map((l) => l.stageId))] } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
      return leads.map((l) => {
        const p = pm.get(l.customerId)!;
        return { leadId: l.id, customer: l.customer, stage: stages.get(l.stageId) ?? null, nextFollowUpAt: l.nextFollowUpAt, lat: p.lat, lng: p.lng, address: p.address, metres: Math.round(distanceM(n, p)) };
      }).filter((x) => x.metres <= n.km * 1000).sort((a, b) => a.metres - b.metres).slice(0, 100);
    });
  }

  place(leadId: string) {
    return this.db.tenant(async (tx) => {
      const l = await this.lead(tx, leadId);
      const p = await tx.fieldPlace.findUnique({ where: { tenantId_customerId: { tenantId: tenantId(), customerId: l.customerId } } });
      return p ? { lat: p.lat, lng: p.lng, address: p.address, source: p.source, updatedAt: p.updatedAt } : null;
    });
  }

  setPlace(leadId: string, body: unknown) {
    const p = parse(PlaceInput, body);
    return this.db.tenant(async (tx) => {
      const l = await this.lead(tx, leadId);
      const data = { lat: p.lat, lng: p.lng, address: p.address ?? null, source: 'manual', setById: auth().userId };
      await tx.fieldPlace.upsert({ where: { tenantId_customerId: { tenantId: tenantId(), customerId: l.customerId } }, create: { tenantId: tenantId(), customerId: l.customerId, ...data }, update: data });
      await this.db.audit(tx, { workspaceId: l.workspaceId, entity: 'customer', entityId: l.customerId, action: 'field.place_set', newValue: { from: 'manual' } });
      return { ok: true };
    });
  }

  // ── Beat plans ──

  beats() {
    return this.db.tenant(async (tx) => {
      const manage = !!auth().permissions[MANAGE];
      const ids = manage ? await visibleUserIds(tx, MANAGE) : [auth().userId];
      const rows = await tx.beatPlan.findMany({ where: { workspaceId: this.wsFilter(), ...(ids ? { assigneeId: { in: ids } } : {}) }, orderBy: [{ isArchived: 'asc' }, { name: 'asc' }], include: { stops: { where: { removedAt: null }, orderBy: { position: 'asc' } } } });
      const nm = await this.names(tx, rows.map((r) => r.assigneeId));
      const leads = await tx.lead.findMany({ where: { id: { in: rows.flatMap((r) => r.stops.map((s) => s.leadId)) } }, select: { id: true, customer: { select: { name: true, city: true } } } });
      const lm = new Map(leads.map((l) => [l.id, l.customer]));
      return rows.map((r) => ({
        id: r.id, name: r.name, assigneeId: r.assigneeId, assigneeName: nm.get(r.assigneeId) ?? '—', weekdays: r.weekdays, dayLabels: r.weekdays.map((d) => WEEKDAYS[d]), notes: r.notes, isArchived: r.isArchived,
        stops: r.stops.map((s) => ({ id: s.id, leadId: s.leadId, note: s.note, customer: lm.get(s.leadId) ?? null })),
      }));
    });
  }

  assignees() {
    return this.db.tenant(async (tx) => {
      const ids = await visibleUserIds(tx, MANAGE);
      return tx.user.findMany({ where: { isActive: true, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    });
  }

  private async checkBeat(tx: Tx, input: z.output<typeof BeatInput>) {
    const ids = await visibleUserIds(tx, MANAGE);
    if (ids && !ids.includes(input.assigneeId)) throw new ForbiddenException({ code: 'NOT_YOUR_TEAM', message: 'You can assign beats only to your team' });
    const u = await tx.user.findFirst({ where: { id: input.assigneeId, isActive: true } });
    if (!u) throw new BadRequestException({ code: 'USER_NOT_FOUND', message: 'Choose an active person' });
    const leadIds = [...new Set(input.stops.map((s) => s.leadId))];
    if (leadIds.length !== input.stops.length) throw new BadRequestException({ code: 'DUPLICATE_STOP', message: 'A customer is on the beat twice' });
    const found = await tx.lead.count({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id: { in: leadIds }, workspaceId: this.ws() }] } });
    if (found !== leadIds.length) throw new BadRequestException({ code: 'LEAD_NOT_FOUND', message: 'A customer on the beat was not found in this business line' });
  }

  createBeat(body: unknown) {
    const input = parse(BeatInput, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      await this.checkBeat(tx, input);
      const b = await tx.beatPlan.create({ data: { tenantId: tenantId(), workspaceId: ws, name: input.name, assigneeId: input.assigneeId, weekdays: input.weekdays, notes: input.notes ?? null, createdById: auth().userId } });
      if (input.stops.length) await tx.beatStop.createMany({ data: input.stops.map((s, i) => ({ tenantId: tenantId(), beatId: b.id, leadId: s.leadId, position: i, note: s.note ?? null })) });
      await this.db.audit(tx, { workspaceId: ws, entity: 'beat_plan', entityId: b.id, action: 'field.beat_created', newValue: { name: b.name, stops: input.stops.length } });
      return { id: b.id };
    });
  }

  updateBeat(id: string, body: unknown) {
    const input = parse(BeatInput, body);
    return this.db.tenant(async (tx) => {
      const b = await tx.beatPlan.findFirst({ where: { id, workspaceId: this.ws() }, include: { stops: { where: { removedAt: null } } } });
      if (!b) throw new NotFoundException({ code: 'BEAT_NOT_FOUND', message: 'Beat plan not found' });
      if (b.isArchived) throw new BadRequestException({ code: 'ARCHIVED', message: 'This beat plan is archived' });
      await this.checkBeat(tx, input);
      await tx.beatPlan.update({ where: { id }, data: { name: input.name, assigneeId: input.assigneeId, weekdays: input.weekdays, notes: input.notes ?? null } });
      // Stops still on the beat keep their id (past visits point at them); removed ones are marked, not deleted.
      const now = new Date();
      for (const old of b.stops) if (!input.stops.some((s) => s.leadId === old.leadId)) await tx.beatStop.update({ where: { id: old.id }, data: { removedAt: now } });
      for (const [i, s] of input.stops.entries()) {
        const old = b.stops.find((o) => o.leadId === s.leadId);
        if (old) await tx.beatStop.update({ where: { id: old.id }, data: { position: i, note: s.note ?? null } });
        else await tx.beatStop.create({ data: { tenantId: tenantId(), beatId: id, leadId: s.leadId, position: i, note: s.note ?? null } });
      }
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'beat_plan', entityId: id, action: 'field.beat_updated', newValue: { name: input.name, stops: input.stops.length } });
      return { ok: true };
    });
  }

  archiveBeat(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await tx.beatPlan.findFirst({ where: { id, workspaceId: this.ws() } });
      if (!b) throw new NotFoundException({ code: 'BEAT_NOT_FOUND', message: 'Beat plan not found' });
      await tx.beatPlan.update({ where: { id }, data: { isArchived: true } });
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'beat_plan', entityId: id, action: 'field.beat_archived', newValue: { name: b.name } });
      return { ok: true };
    });
  }

  // ── Report ──

  /** Per person: duty time, km travelled, visits, average visit, beat coverage and outcomes (up to 62 days). */
  async report(q: unknown, res: Response) {
    const r = parse(Range, q);
    const to = r.to ?? istDate(new Date()), from = r.from ?? to;
    if (from > to) throw new BadRequestException({ code: 'BAD_RANGE', message: 'The start date is after the end date' });
    const list = days(from, to);
    if (list[list.length - 1] !== to) throw new BadRequestException({ code: 'RANGE_TOO_LONG', message: 'Choose up to 62 days' });
    const rows = await this.db.tenant(async (tx) => {
      const ids = await this.people(tx);
      if (r.userId) await this.canSee(tx, r.userId);
      const who: Prisma.StringFilter | string | undefined = r.userId ?? (ids ? { in: ids } : undefined);
      const span = { gte: istDayStart(from), lt: istDayStart(nextDay(to)) };
      const duties = await tx.fieldDuty.findMany({ where: { workspaceId: this.wsFilter(), day: { gte: from, lte: to }, ...(who ? { userId: who } : {}) }, include: { pings: { select: { lat: true, lng: true, at: true, accuracyM: true } } } });
      const visits = await tx.fieldVisit.findMany({ where: { workspaceId: this.wsFilter(), checkInAt: span, ...(who ? { userId: who } : {}) }, select: { userId: true, checkInAt: true, checkOutAt: true, outcome: true, placeState: true, beatStopId: true } });
      const beats = await tx.beatPlan.findMany({ where: { workspaceId: this.wsFilter(), isArchived: false, ...(who ? { assigneeId: who } : {}) }, include: { _count: { select: { stops: { where: { removedAt: null } } } } } });
      const users = [...new Set([...duties.map((d) => d.userId), ...visits.map((v) => v.userId), ...beats.map((b) => b.assigneeId)])];
      const nm = await this.names(tx, users);
      return users.map((u) => {
        const planned = list.reduce((s, d) => s + beats.filter((b) => b.assigneeId === u && b.weekdays.includes(istWeekday(istDayStart(d)))).reduce((x, b) => x + b._count.stops, 0), 0);
        const myDuties = duties.filter((d) => d.userId === u);
        // Distance per duty (routes do not join across duties).
        const km = Math.round(myDuties.reduce((s, d) => s + (d.km ?? routeKm(d.pings)), 0) * 10) / 10;
        const myVisits = visits.filter((v) => v.userId === u);
        // Coverage counts each planned stop once per day it was visited.
        const sum = fieldSummary({ duties: myDuties, fixes: [], visits: myVisits.map((v) => ({ ...v, beatStopId: v.beatStopId ? `${v.beatStopId}:${istDate(v.checkInAt)}` : null })), plannedStops: planned });
        return { userId: u, name: nm.get(u) ?? '—', days: new Set(myDuties.map((d) => d.day)).size, ...sum, km };
      }).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name));
    });
    if (r.format === 'csv') {
      const esc = (v: unknown) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const head = ['Person', 'Days on duty', 'Duty hours', 'Km', 'Visits', 'Completed', 'Avg visit (min)', 'Away from place', 'Planned stops', 'Stops covered', 'Coverage %', ...Object.values(FIELD_OUTCOMES)];
      const lines = rows.map((x) => [x.name, x.days, (x.dutyMinutes / 60).toFixed(1), x.km, x.visits, x.completed, x.avgVisitMinutes, x.awayCheckIns, x.plannedStops, x.coveredStops, x.coverage ?? '', ...Object.keys(FIELD_OUTCOMES).map((k) => x.outcomes[k] ?? 0)].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="field-report-${from}-to-${to}.csv"`);
      return [head.map(esc).join(','), ...lines].join('\n');
    }
    return { from, to, rows };
  }
}

/** Routes of FieldController (Express). */
export const FieldRoutes = controller({ prefix: 'api/v1/field', feature: 'module.field', create: (get) => new FieldController(get(DbService)) }, (r, c) => {
  r.get('me', { perm: WORK }, () => c.me());
  r.post('duty/start', { perm: WORK }, (req) => c.startDuty(req.body));
  r.post('duty/end', { perm: WORK, status: 200 }, (req) => c.stopDuty(req.body));
  r.post('ping', { perm: WORK, status: 200 }, (req) => c.ping(req.body));
  r.post('visits', { perm: WORK }, (req) => c.checkIn(req.body));
  r.post('visits/:id/check-out', { perm: WORK, status: 200 }, (req) => c.checkOut(param(req, 'id'), req.body));
  r.put('visits/:id/voice', { perm: WORK }, (req) => c.voice(param(req, 'id'), query(req, 'sec'), req));
  r.get('visits/:id/voice', { perm: WORK, manual: true }, (req, res) => c.playVoice(param(req, 'id'), res));
  r.post('visits/:id/save-place', { perm: WORK, status: 200 }, (req) => c.savePlace(param(req, 'id')));
  r.get('visits', { perm: WORK }, (req) => c.visits(query(req)));
  r.get('team', { perm: WORK }, () => c.team());
  r.get('route', { perm: WORK }, (req) => c.route(query(req, 'userId'), query(req, 'day')));
  r.get('nearby', { perm: WORK }, (req) => c.nearby(query(req)));
  r.get('places/:leadId', { perm: WORK }, (req) => c.place(param(req, 'leadId')));
  r.put('places/:leadId', { perm: MANAGE }, (req) => c.setPlace(param(req, 'leadId'), req.body));
  r.get('beats', { perm: WORK }, () => c.beats());
  r.get('assignees', { perm: MANAGE }, () => c.assignees());
  r.post('beats', { perm: MANAGE }, (req) => c.createBeat(req.body));
  r.patch('beats/:id', { perm: MANAGE }, (req) => c.updateBeat(param(req, 'id'), req.body));
  r.post('beats/:id/archive', { perm: MANAGE, status: 200 }, (req) => c.archiveBeat(param(req, 'id')));
  r.get('report', { perm: WORK }, (req, res) => c.report(query(req), res));
});

