import { z } from 'zod';
import { meetingIdText, zoomMeetingId } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { BadRequestException, HttpException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { storage } from '../../common/storage';
import { rateLimit } from '../integration-runtime';
import { addAsLesson, courseOf, noteMeeting, videoKey, zoomConfig, type RecordingRow } from './recording-core';
import { recentMeetings } from './zoom';

const MANAGE = 'events.manage';
const RoomInput = z.object({ meeting: z.string().trim().min(9).max(500), name: z.string().trim().min(2).max(120), packageId: z.string().uuid(), review: z.boolean().default(false) });
const Assign = z.object({ packageId: z.string().uuid(), review: z.boolean().default(true) });
const Publish = z.object({ title: z.string().trim().min(2).max(160).optional() });

/** Class recordings from Zoom: which course each goes into, checking one before students see it, and trying again. */
export class RecordingsController {
  constructor(private db: DbService) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  /** Recordings without a course can be any meeting of the company, so only people who manage integrations see them. */
  private seesAll() { return !!auth().permissions['integrations.manage']; }
  private async find(tx: Tx, id: string) {
    const r = await tx.classRecording.findUnique({ where: { id } });
    const mine = r && (r.workspaceId === this.ws() || (r.workspaceId === null && this.seesAll()));
    if (!mine) throw new NotFoundException({ code: 'RECORDING_NOT_FOUND', message: 'Recording not found' });
    return r;
  }
  private async course(tx: Tx, packageId: string) {
    const c = await courseOf(tx, packageId, this.ws());
    if (!c) throw new BadRequestException({ code: 'PACKAGE_NOT_FOUND', message: 'That course is not in this business line' });
    return c;
  }
  private wrong(message: string) { return new BadRequestException({ code: 'NOT_POSSIBLE_NOW', message }); }
  private view(r: RecordingRow) {
    return {
      id: r.id, title: r.title, topic: r.topic, meeting: meetingIdText(r.meetingId), status: r.status, packageId: r.packageId, eventId: r.eventId, videoId: r.status === 'ready' || r.status === 'review' ? r.videoId : null, startedAt: r.startedAt, durationSec: r.durationSec,
      percent: r.status === 'copying' && r.fileBytes ? Math.min(99, Math.floor((Number(r.copiedBytes) / Number(r.fileBytes)) * 100)) : null, error: r.error, nextAttemptAt: r.status === 'waiting' && r.attempts ? r.nextAttemptAt : null,
    };
  }

  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.classRecording.findMany({ where: { OR: [{ workspaceId: ws }, ...(this.seesAll() ? [{ workspaceId: null }] : [])] }, orderBy: { startedAt: 'desc' }, take: 200 });
      const rooms = await tx.recordingRoom.findMany({ where: { workspaceId: ws }, orderBy: { name: 'asc' } });
      const courses = await tx.package.findMany({ where: { workspaceId: ws, isArchived: false, accessKind: { not: 'none' } }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
      return { connected: !!(await zoomConfig(tx)), rows: rows.map((r) => this.view(r)), rooms: rooms.map((r) => ({ id: r.id, meeting: meetingIdText(r.meetingId), name: r.name, packageId: r.packageId, review: r.review })), courses };
    });
  }

  private meetingId(text: string) {
    const id = zoomMeetingId(text);
    if (!id) throw new BadRequestException({ code: 'NO_MEETING_NUMBER', message: 'Paste a Zoom join link with a meeting number in it, or type the meeting number' });
    return id;
  }

  addRoom(body: unknown) {
    const input = parse(RoomInput, body);
    const meetingId = this.meetingId(input.meeting);
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, input.packageId);
      if (await tx.recordingRoom.findUnique({ where: { tenantId_meetingId: { tenantId: tenantId(), meetingId } }, select: { id: true } })) throw new BadRequestException({ code: 'MEETING_TAKEN', message: 'This Zoom meeting already goes into a course' });
      const r = await tx.recordingRoom.create({ data: { tenantId: tenantId(), workspaceId: this.ws(), packageId: c.id, meetingId, name: input.name, review: input.review, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'recording_room', entityId: r.id, action: 'recording_room.created', newValue: { name: r.name, course: c.name, meetingId } });
      return { id: r.id };
    });
  }

  private async room(tx: Tx, id: string) {
    const r = await tx.recordingRoom.findUnique({ where: { id } });
    if (!r || r.workspaceId !== this.ws()) throw new NotFoundException({ code: 'ROOM_NOT_FOUND', message: 'This Zoom meeting is not set up' });
    return r;
  }

  editRoom(id: string, body: unknown) {
    const input = parsePatch(RoomInput.omit({ meeting: true }).partial(), body);
    return this.db.tenant(async (tx) => {
      const old = await this.room(tx, id);
      if (input.packageId) await this.course(tx, input.packageId);
      const r = await tx.recordingRoom.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'recording_room', entityId: id, action: 'recording_room.updated', oldValue: { name: old.name, packageId: old.packageId, review: old.review }, newValue: { name: r.name, packageId: r.packageId, review: r.review } });
      return { ok: true };
    });
  }

  removeRoom(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.room(tx, id);
      await tx.recordingRoom.delete({ where: { id } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'recording_room', entityId: id, action: 'recording_room.removed', oldValue: { name: r.name, meetingId: r.meetingId } });
      return { ok: true };
    });
  }

  /** Puts a recording without a course, left out or failed, into a course. */
  assign(id: string, body: unknown) {
    const input = parse(Assign, body);
    return this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      if (!['unmatched', 'skipped', 'failed'].includes(r.status)) throw this.wrong('This recording already goes into a course');
      const c = await this.course(tx, input.packageId);
      const done = await tx.classRecording.updateMany({ where: { id, status: r.status }, data: { workspaceId: this.ws(), packageId: c.id, review: input.review, ownerId: auth().userId, status: 'waiting', attempts: 0, nextAttemptAt: new Date(), error: null } });
      if (!done.count) throw this.wrong('This recording has just changed. Open the page again.');
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'class_recording', entityId: id, action: 'class_recording.assigned', newValue: { title: r.title, course: c.name } });
      return { ok: true };
    });
  }

  /** Staff have watched it: students may see it now. */
  publish(id: string, body: unknown) {
    const input = parse(Publish, body ?? {});
    return this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      const done = await tx.classRecording.updateMany({ where: { id, status: 'review' }, data: { status: 'ready', ...(input.title ? { title: input.title } : {}) } });
      if (!done.count) throw this.wrong('This recording is not waiting for a check');
      await tx.classVideo.updateMany({ where: { id: r.videoId!, uploadStatus: 'review' }, data: { uploadStatus: 'ready', ...(input.title ? { title: input.title } : {}) } });
      await addAsLesson(tx, { id: r.videoId!, packageId: r.packageId!, title: input.title ?? r.title });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'class_video', entityId: r.videoId!, action: 'class_video.approved', newValue: { title: input.title ?? r.title } });
      return { ok: true };
    });
  }

  /** Not for students: a copy waiting for a check is removed from the course (the recording on Zoom stays). */
  async skip(id: string) {
    const gone = await this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      if (r.status === 'ready') throw this.wrong('This recording is already in the course. Archive the video instead.');
      if (r.status === 'skipped') return null;
      const done = await tx.classRecording.updateMany({ where: { id, status: r.status }, data: { status: 'skipped', error: null, videoId: null, copiedBytes: 0 } });
      if (!done.count) throw this.wrong('This recording has just changed. Open the page again.');
      if (r.status === 'review') await tx.classVideo.updateMany({ where: { id: r.videoId!, uploadStatus: 'review' }, data: { isArchived: true, uploadStatus: 'none', fileKey: null } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'class_recording', entityId: id, action: 'class_recording.left_out', newValue: { title: r.title } });
      return r.videoId ? videoKey(r.tenantId, r.videoId) : null;
    });
    if (gone) { await storage.dropPart(gone); await storage.remove(gone); }
    return { ok: true };
  }

  retry(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      const done = await tx.classRecording.updateMany({ where: { id, packageId: { not: null }, OR: [{ status: 'failed' }, { status: 'waiting' }] }, data: { status: 'waiting', attempts: 0, nextAttemptAt: new Date(), error: null } });
      if (!done.count) throw this.wrong('Only a recording that could not be copied can be tried again');
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'class_recording', entityId: id, action: 'class_recording.retried', newValue: { title: r.title } });
      return { ok: true };
    });
  }

  /** Looks on Zoom for the last 30 days, for classes whose message never arrived (or that were before the set-up). */
  async sync() {
    this.ws();
    rateLimit(`zoom-sync:${tenantId()}`, 4);
    const cfg = await this.db.tenant(zoomConfig);
    if (!cfg) throw new BadRequestException({ code: 'ZOOM_OFF', message: 'Connect Zoom first (Integrations → Zoom)' });
    const meetings = await recentMeetings(cfg).catch((e) => { throw new HttpException({ code: 'ZOOM_REFUSED', message: e instanceof Error ? e.message : 'Zoom could not be reached' }, 502); });
    let added = 0, matched = 0;
    for (const m of meetings) { const r = await this.db.tenant((tx) => noteMeeting(tx, m, null)); added += r.added; matched += r.matched; }
    // People who do not see recordings without a course are not told about them either.
    return { matched, unmatched: this.seesAll() ? added - matched : 0 };
  }
}

/** Routes of RecordingsController (Express). */
export const RecordingsRoutes = controller({ prefix: 'api/v1/recordings', feature: 'svc.class_videos', create: (get) => new RecordingsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: MANAGE }, () => c.list());
  r.post('sync', { perm: MANAGE, status: 200 }, () => c.sync());
  r.post('rooms', { perm: MANAGE }, (req) => c.addRoom(req.body));
  r.patch('rooms/:id', { perm: MANAGE }, (req) => c.editRoom(param(req, 'id'), req.body));
  r.delete('rooms/:id', { perm: MANAGE }, (req) => c.removeRoom(param(req, 'id')));
  r.post(':id/assign', { perm: MANAGE, status: 200 }, (req) => c.assign(param(req, 'id'), req.body));
  r.post(':id/publish', { perm: MANAGE, status: 200 }, (req) => c.publish(param(req, 'id'), req.body));
  r.post(':id/skip', { perm: MANAGE, status: 200 }, (req) => c.skip(param(req, 'id')));
  r.post(':id/retry', { perm: MANAGE, status: 200 }, (req) => c.retry(param(req, 'id')));
});
