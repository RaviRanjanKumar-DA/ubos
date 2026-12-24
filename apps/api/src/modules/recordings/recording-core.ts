import { COURSE_LIMITS, MIN_RECORDING_SEC, nearestEvent, recordingParts, recordingTitle, zoomMeetingId } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { tenantId } from '../../common/context';
import { decrypt, encrypt } from '../../auth/crypto';
import { readConfig } from '../integration-runtime';
import type { ZoomMeeting } from './zoom';

export type RecordingRow = NonNullable<Awaited<ReturnType<Tx['classRecording']['findUnique']>>>;
export interface Source { url: string; token: string | null; until: number }
export const readSource = (enc: string | null): Source | null => { try { return enc ? JSON.parse(decrypt(enc)) : null; } catch { return null; } };
export const sealSource = (s: Source) => encrypt(JSON.stringify(s));
export const videoKey = (tenant: string, videoId: string) => `${tenant}/videos/${videoId}`;

/** The organization's own Zoom app, when it is switched on. */
export async function zoomConfig(tx: Tx) {
  const conn = await tx.integrationConnection.findFirst({ where: { key: 'zoom', workspaceId: null, status: 'active' } });
  const cfg = readConfig(conn?.configEncrypted);
  return conn && cfg.values.webhookSecret ? cfg : null;
}

/** A course (package with access) of a business line that can take a video. */
export const courseOf = (tx: Tx, packageId: string, workspaceId: string) =>
  tx.package.findFirst({ where: { id: packageId, workspaceId, isArchived: false, accessKind: { not: 'none' } }, select: { id: true, name: true } });

/** Where a recording of this meeting belongs: the event nearest in time with a course, else the course's fixed meeting. */
async function placeFor(tx: Tx, meetingId: string, at: Date) {
  const events = (await tx.event.findMany({ where: { recordingPackageId: { not: null }, isArchived: false, status: { not: 'cancelled' }, joinUrl: { contains: meetingId } }, select: { id: true, title: true, joinUrl: true, startsAt: true, workspaceId: true, recordingPackageId: true, recordingReview: true, createdById: true } }))
    .filter((e) => zoomMeetingId(e.joinUrl) === meetingId);
  const e = nearestEvent(events, at);
  if (e && (await courseOf(tx, e.recordingPackageId!, e.workspaceId))) return { workspaceId: e.workspaceId, packageId: e.recordingPackageId!, eventId: e.id, name: e.title, review: e.recordingReview, ownerId: e.createdById };
  const r = await tx.recordingRoom.findUnique({ where: { tenantId_meetingId: { tenantId: tenantId(), meetingId } } });
  if (r && (await courseOf(tx, r.packageId, r.workspaceId))) return { workspaceId: r.workspaceId, packageId: r.packageId, eventId: null, name: r.name, review: r.review, ownerId: r.createdById };
  return null;
}

/**
 * Notes the recordings of one meeting. A stretch already known is left as it is (Zoom can tell the same news twice), so
 * nothing is copied or shown again. Returns how many are new and how many of them have a course.
 */
export async function noteMeeting(tx: Tx, m: ZoomMeeting, token: string | null) {
  const meetingId = String(m.id ?? '').replace(/\D/g, ''), uuid = String(m.uuid ?? '').slice(0, 200);
  const parts = meetingId && uuid ? recordingParts(uuid, m.recording_files) : [];
  if (!parts.length) return { added: 0, matched: 0 };
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`zoom-meeting:${tenantId()}:${uuid}`}))`;
  const known = new Set((await tx.classRecording.findMany({ where: { externalId: { in: parts.map((p) => p.externalId) } }, select: { externalId: true } })).map((r) => r.externalId));
  const place = await placeFor(tx, meetingId, parts[0].startedAt);
  const topic = (m.topic ?? '').trim().slice(0, 200) || 'Live class';
  // Very short stretches are left out, and do not count when parts are numbered.
  const long = parts.filter((p) => p.durationSec >= MIN_RECORDING_SEC);
  const fresh = parts.filter((p) => !known.has(p.externalId));
  for (const p of fresh) {
    const short = p.durationSec < MIN_RECORDING_SEC;
    await tx.classRecording.create({ data: {
      tenantId: tenantId(), externalId: p.externalId, meetingUuid: uuid, meetingId, topic, title: recordingTitle(place?.name ?? topic, p.startedAt, long.indexOf(p) + 1, short ? 1 : long.length),
      startedAt: p.startedAt, durationSec: p.durationSec, fileBytes: p.bytes, sourceEnc: sealSource({ url: p.url, token, until: token ? Date.now() + 23 * 3_600_000 : 0 }),
      workspaceId: place?.workspaceId ?? null, packageId: place?.packageId ?? null, eventId: place?.eventId ?? null, review: place?.review ?? false, ownerId: place?.ownerId ?? null,
      status: !place ? 'unmatched' : short ? 'skipped' : 'waiting', error: place && short ? 'Shorter than 2 minutes' : null,
    } });
  }
  return { added: fresh.length, matched: place ? fresh.length : 0 };
}

/**
 * In a course with chapters (8.11) students only see lessons, so the recording becomes one. It goes where the last
 * recording is now (staff may have renamed that chapter or moved the lesson), or into a new chapter at the end.
 */
export async function addAsLesson(tx: Tx, v: { id: string; packageId: string; title: string }) {
  const c = await tx.course.findUnique({ where: { packageId: v.packageId }, include: { chapters: { where: { isArchived: false } }, lessons: { where: { isArchived: false } } } });
  if (!c || c.lessons.some((l) => l.videoId === v.id) || c.lessons.length >= COURSE_LIMITS.lessons) return;
  const recorded = new Set((await tx.classRecording.findMany({ where: { packageId: v.packageId, status: 'ready', videoId: { in: c.lessons.flatMap((l) => l.videoId ?? []) } }, select: { videoId: true } })).map((r) => r.videoId));
  const last = c.lessons.filter((l) => recorded.has(l.videoId)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const chapterId = c.chapters.find((x) => x.id === last?.chapterId)?.id
    ?? (await tx.courseChapter.create({ data: { tenantId: c.tenantId, courseId: c.id, title: 'Live classes', position: Math.max(-1, ...c.chapters.map((x) => x.position)) + 1 } })).id;
  await tx.courseLesson.create({ data: { tenantId: c.tenantId, courseId: c.id, chapterId, title: v.title, kind: 'video', videoId: v.id, position: Math.max(-1, ...c.lessons.filter((l) => l.chapterId === chapterId).map((l) => l.position)) + 1 } });
}
