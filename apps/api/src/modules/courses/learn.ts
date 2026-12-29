import type { Request, Response } from 'express';
import { z } from 'zod';
import { addWatch, courseDone } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { alwaysSays, markVideoDevice, videoDevice } from '../events/video-files';
import { customerMark, protectionOf, seatLost, takeSeat } from '../events/video-protection';
import { customerVideo, playable } from '../events/videos.controller';
import { studied } from '../community/community-core';
import { studentCourses } from './course-core';

// Studying a course, the same for a customer in the portal and for staff in training (8.30). `learner` is a customer's id or a trainee key.

export const Progress = z.object({ watchedSeconds: z.number().min(0).max(100_000).optional(), position: z.number().min(0).max(1_000_000).optional(), duration: z.number().min(0).max(1_000_000).optional(), watched: z.boolean().optional() });

/** Opens a video: counts the view and returns how to play it (our stream, an embedded player, or a link). */
export async function playVideo(tx: Tx, learner: string, org: string, id: string, req: Request, res: Response) {
  const v = await customerVideo(tx, learner, id);
  const device = markVideoDevice(req, res, v.tenantId), guard = await protectionOf(tx, v.workspaceId);
  const how = playable(v, org, { viewer: learner, device, strict: alwaysSays(req) });
  if (guard.oneScreen) await takeSeat(tx, v.tenantId, learner, device);
  const seen = await tx.videoView.upsert({ where: { videoId_customerId: { videoId: id, customerId: learner } }, create: { tenantId: v.tenantId, videoId: id, customerId: learner, opens: 1 }, update: { opens: { increment: 1 }, lastAt: new Date() } });
  return { ...how, mark: await customerMark(tx, learner, guard), title: v.title, description: v.description, durationSec: v.durationSec, percent: seen.percent, completed: !!seen.completedAt };
}

/** Progress from our player (about every 30 seconds), or "mark as watched" for embedded and linked videos. */
export async function videoProgress(tx: Tx, learner: string, id: string, input: z.infer<typeof Progress>, req: Request) {
  const v = await customerVideo(tx, learner, id);
  // Our own player reports what was really watched, so an uploaded video cannot simply be ticked off.
  if (input.watched && v.source === 'upload') throw new BadRequestException({ code: 'WATCH_VIDEO', message: 'Watch the video to finish it' });
  const prev = await tx.videoView.findUnique({ where: { videoId_customerId: { videoId: id, customerId: learner } } });
  if (!prev) throw new BadRequestException({ code: 'NOT_OPENED', message: 'Open the video first' });
  const next = input.watched ? { secondsWatched: prev.secondsWatched, percent: 100, completed: true } : addWatch({ secondsWatched: prev.secondsWatched, percent: prev.percent, completed: !!prev.completedAt }, { watchedSeconds: input.watchedSeconds ?? 0, position: input.position ?? 0, duration: input.duration ?? 0 });
  await tx.videoView.update({ where: { id: prev.id }, data: { secondsWatched: next.secondsWatched, percent: next.percent, lastAt: new Date(), ...(next.completed && !prev.completedAt ? { completedAt: new Date() } : {}) } });
  if (next.completed && !prev.completedAt) await studied(tx, learner, v.packageId, 'lesson', id);
  if (v.source === 'upload' && !v.durationSec && input.duration && input.duration > 0) await tx.classVideo.update({ where: { id }, data: { durationSec: Math.round(input.duration) } });
  const taken = v.source === 'upload' && (await protectionOf(tx, v.workspaceId)).oneScreen && (await seatLost(tx, v.tenantId, learner, videoDevice(req, v.tenantId)));
  return { percent: next.percent, completed: next.completed, taken };
}

/** The published courses this learner can study now, with every lesson: open, finished, or when it opens. */
export async function myCourses(tx: Tx, learner: string) {
  return (await studentCourses(tx, learner)).map(({ course: c, lessons, states, steps, accessUntil }) => ({
    id: c.id, name: c.package.name, about: c.about, accessUntil, ...courseDone(lessons.map((l) => l.id), steps.done),
    chapters: c.chapters.map((ch) => ({ id: ch.id, title: ch.title, lessons: lessons.filter((l) => l.chapterId === ch.id).map((l) => ({ id: l.id, title: l.title, kind: l.kind, durationSec: l.video?.durationSec ?? null, seen: steps.seen.has(l.id), ...states.get(l.id)! })) })).filter((ch) => ch.lessons.length),
  }));
}

/** A lesson that is open for this learner, or the reason why not. */
export async function openLesson(tx: Tx, learner: string, id: string, lessonId: string) {
  const [c] = await studentCourses(tx, learner, { id });
  const l = c?.lessons.find((x) => x.id === lessonId);
  if (!l) throw new NotFoundException({ code: 'LESSON_NOT_FOUND', message: 'This lesson is not available to you' });
  const s = c.states.get(l.id)!;
  if (!s.open) throw new ForbiddenException({ code: 'LESSON_SHUT', message: s.needs ? 'Finish the lesson before this one first' : 'This lesson is not open yet' });
  return { ...l, done: s.done, packageId: c.course.packageId };
}

/** Its text, and what to play or show. A video then plays through /videos/<videoId>/play. */
export async function readLesson(tx: Tx, learner: string, id: string, lessonId: string) {
  const l = await openLesson(tx, learner, id, lessonId);
  if (l.kind !== 'video') await tx.lessonProgress.createMany({ data: { tenantId: l.tenantId, lessonId: l.id, customerId: learner }, skipDuplicates: true });
  return { id: l.id, title: l.title, kind: l.kind, body: l.body, videoId: l.videoId, fileName: l.fileName, fileType: l.fileType, done: l.done };
}

/** A text or file lesson is finished when the learner says so; a video lesson when the video was watched. */
export async function finishLesson(tx: Tx, learner: string, id: string, lessonId: string) {
  const l = await openLesson(tx, learner, id, lessonId);
  if (l.kind === 'video') throw new BadRequestException({ code: 'WATCH_VIDEO', message: 'Watch the video to finish this lesson' });
  const r = await tx.lessonProgress.updateMany({ where: { lessonId: l.id, customerId: learner, doneAt: null }, data: { doneAt: new Date() } });
  if (r.count) await studied(tx, learner, l.packageId, 'lesson', l.id);
  if (!r.count && !l.done) throw new BadRequestException({ code: 'NOT_OPENED', message: 'Open the lesson first' });
  return { done: true };
}
