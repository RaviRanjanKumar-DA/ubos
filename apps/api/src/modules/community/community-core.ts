import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import type { Community, CommunityChallenge, CommunityMember } from '@prisma/client';
import { bareJpeg, boardFrom, BOARD_PERIODS, challengeEnd, challengeState, COMMUNITY, COMMUNITY_POINTS, dayPlus, memberName, memberNameFits, streakAfter, streakNow, traineeOf, type BoardPeriod, type CommunityPointKind } from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { tenantFeatures } from '../../common/auth-for';
import { tenantId } from '../../common/context';
import { istDate } from '../../common/ist';
import { notify } from '../../common/notify';
import { rateLimit } from '../../common/rate-limit';
import { readUpload } from '../../common/read-upload';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { liveAccess } from '../courses/course-core';
import { managersOf } from '../orders/stock';

// What customers (from the portal) and the team (from the app) do in a community. A member sees only communities they
// have access to; the team sees also what is hidden.

export type Viewer = { member: CommunityMember; userId?: undefined } | { member?: undefined; userId: string };
const today = () => istDate(new Date()), asDay = (d: string) => new Date(`${d}T00:00:00Z`), dayOf = (d: Date | null) => d && d.toISOString().slice(0, 10);
const gone = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This is no longer here' });
const isId = (id: string) => z.string().uuid().safeParse(id).success;

export const PostBody = z.object({ text: z.string().trim().max(COMMUNITY.textMax).default(''), photoId: z.string().uuid().nullable().default(null), challengeId: z.string().uuid().nullable().default(null) }).strict();
export const CommentBody = z.object({ text: z.string().trim().min(1, 'Write something first').max(COMMUNITY.commentMax) }).strict();
export const ReportBody = z.object({ reason: z.string().trim().min(3, 'Say in a few words what is wrong').max(300), commentId: z.string().uuid().nullable().default(null) }).strict();
export const MeBody = z.object({ name: z.string().trim().refine(memberNameFits, 'Choose a name of 2 to 40 letters, without a phone number or address').optional(), mails: z.boolean().optional() }).strict();

// ── Coming in ──

/** Open communities this customer may enter. */
async function openTo(tx: Tx, customerId: string, id?: string): Promise<Community[]> {
  if (!(await tenantFeatures(tx)).features.has('svc.community')) return [];
  const has = (await tx.customerAccess.findMany({ where: { AND: [{ customerId }, liveAccess(new Date())] }, select: { packageId: true } })).map((a) => a.packageId);
  return tx.community.findMany({ where: { isOpen: true, ...(id ? { id } : {}), OR: [{ forAll: true }, { packageIds: { hasSome: has } }] }, orderBy: { createdAt: 'asc' } });
}
/** The member row, made on the first visit. */
export async function enter(tx: Tx, customerId: string, id: string): Promise<{ community: Community; member: CommunityMember }> {
  const [community] = isId(id) ? await openTo(tx, customerId, id) : [];
  if (!community) throw new NotFoundException({ code: 'COMMUNITY_NOT_FOUND', message: 'This community is not available to you' });
  const key = { communityId_customerId: { communityId: id, customerId } };
  let member = await tx.communityMember.findUnique({ where: key });
  if (!member) {
    const c = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { name: true } });
    await tx.communityMember.createMany({ data: { tenantId: tenantId(), communityId: id, customerId, name: memberName(c.name) }, skipDuplicates: true });
    member = await tx.communityMember.findUniqueOrThrow({ where: key });
  }
  if (member.blockedAt) throw new ForbiddenException({ code: 'COMMUNITY_BLOCKED', message: 'You can no longer take part in this community' });
  return { community, member };
}
export async function myCommunities(tx: Tx, customerId: string) {
  const list = await openTo(tx, customerId);
  const blocked = new Set((await tx.communityMember.findMany({ where: { customerId, blockedAt: { not: null } }, select: { communityId: true } })).map((m) => m.communityId));
  return list.filter((c) => !blocked.has(c.id)).map((c) => ({ id: c.id, name: c.name, about: c.about }));
}
export const meIn = (m: CommunityMember) => ({ name: m.name, mails: m.mails, points: m.points, streak: streakNow({ days: m.streak, best: m.bestStreak, lastDay: dayOf(m.lastDay) }, today()), best: m.bestStreak, todayDone: dayOf(m.lastDay) === today() });

// ── Points ──

/** Points for something done, once per `ref`, up to the day's limit; everything but a like from others also carries the streak. */
export async function award(tx: Tx, memberId: string, kind: CommunityPointKind, ref: string) {
  await tx.$executeRaw`SELECT 1 FROM "CommunityMember" WHERE "id" = ${memberId} FOR UPDATE`;
  const m = await tx.communityMember.findUniqueOrThrow({ where: { id: memberId } }), rule = COMMUNITY_POINTS[kind], day = today();
  const s = kind === 'like' ? null : streakAfter({ days: m.streak, best: m.bestStreak, lastDay: dayOf(m.lastDay) }, day);
  const room = (await tx.communityPoint.count({ where: { memberId, kind, day: asDay(day) } })) < rule.perDay;
  const got = room ? (await tx.communityPoint.createMany({ data: { tenantId: m.tenantId, communityId: m.communityId, memberId, kind, ref, points: rule.points, day: asDay(day) }, skipDuplicates: true })).count : 0;
  await tx.communityMember.update({ where: { id: memberId }, data: { points: { increment: got * rule.points }, ...(s ? { streak: s.days, bestStreak: s.best, lastDay: asDay(s.lastDay!) } : {}) } });
}
/** What was taken off the page takes its points along. */
async function takeBack(tx: Tx, where: Prisma.CommunityPointWhereInput) {
  const rows = await tx.communityPoint.findMany({ where });
  for (const r of rows) if ((await tx.communityPoint.deleteMany({ where: { id: r.id } })).count) await tx.communityMember.update({ where: { id: r.memberId }, data: { points: { decrement: r.points } } });
}
/** Learning counts in every community of that course which the student has visited. */
export async function studied(tx: Tx, learner: string, packageId: string, kind: 'lesson' | 'test', ref: string) {
  if (traineeOf(learner)) return;
  const members = await tx.communityMember.findMany({ where: { customerId: learner, blockedAt: null, community: { isOpen: true, OR: [{ forAll: true }, { packageIds: { has: packageId } }] } }, select: { id: true } });
  if (!members.length || !(await tenantFeatures(tx)).features.has('svc.community')) return;
  for (const m of members) await award(tx, m.id, kind, ref);
}

// ── Posts ──

const POST = { member: { select: { id: true, name: true, blockedAt: true } }, photo: { select: { id: true } }, challenge: { select: { id: true, title: true } } } satisfies Prisma.CommunityPostInclude;
type FullPost = Prisma.CommunityPostGetPayload<{ include: typeof POST }>;
const by = (v: Viewer, r: { memberId: string | null; userId: string | null; member: { id: string; name: string; blockedAt: Date | null } | null }) => ({ name: r.member?.name ?? null, team: !!r.userId, mine: v.member ? r.memberId === v.member.id : r.userId === v.userId, ...(v.member ? {} : { memberId: r.memberId, blocked: !!r.member?.blockedAt }) });
/** What this viewer sees: hidden things are for the team and, so that nobody wonders, for the author. */
const seen = (v: Viewer): { deletedAt: null; OR?: object[] } => ({ deletedAt: null, ...(v.member ? { OR: [{ hiddenAt: null }, { memberId: v.member.id }] } : {}) });

async function show(tx: Tx, v: Viewer, rows: FullPost[]) {
  const liked = v.member ? new Set((await tx.communityLike.findMany({ where: { memberId: v.member.id, postId: { in: rows.map((r) => r.id) } }, select: { postId: true } })).map((l) => l.postId)) : new Set();
  return rows.map((r) => ({ id: r.id, by: by(v, r), text: r.text, photoId: r.photo?.id ?? null, challenge: r.challenge, pinned: !!r.pinnedAt, hidden: r.hiddenAt ? r.hiddenWhy : null, likes: r.likes, liked: liked.has(r.id), comments: r.commentCount, at: r.createdAt, ...(v.member ? {} : { mail: r.mailAll ? (r.mailedAt ? 'sent' : 'sending') : null }) }));
}
/** Newest first; pinned ones stand on top of the first page. `before` is the last post of the page before. */
export async function feed(tx: Tx, v: Viewer, communityId: string, q: { before?: string; challengeId?: string }) {
  const last = q.before && isId(q.before) ? await tx.communityPost.findFirst({ where: { id: q.before, communityId }, select: { id: true, createdAt: true } }) : null;
  if (q.before && !last) throw gone();
  const base = { communityId, ...(q.challengeId && isId(q.challengeId) ? { challengeId: q.challengeId } : {}) }, pins = !q.challengeId;
  const older = last ? { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : {};
  const rows = await tx.communityPost.findMany({ where: { AND: [base, seen(v), older, pins ? { pinnedAt: null } : {}] }, include: POST, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: COMMUNITY.page + 1 });
  const top = pins && !last ? await tx.communityPost.findMany({ where: { AND: [base, seen(v), { pinnedAt: { not: null } }] }, include: POST, orderBy: { pinnedAt: 'desc' }, take: 10 }) : [];
  return { posts: await show(tx, v, [...top, ...rows.slice(0, COMMUNITY.page)]), more: rows.length > COMMUNITY.page };
}
/** One post this viewer may see. */
async function post(tx: Tx, v: Viewer, id: string, ws?: string): Promise<FullPost> {
  const p = isId(id) ? await tx.communityPost.findFirst({ where: { AND: [{ id }, seen(v), v.member ? { communityId: v.member.communityId } : { community: { workspaceId: ws } }] }, include: POST }) : null;
  if (!p) throw gone();
  return p;
}
export { post as postFor };

export async function addPost(tx: Tx, v: Viewer, c: Community, i: z.infer<typeof PostBody>, mailAll = false) {
  if (v.member) { rateLimit(`community:${v.member.id}`, 10); if (!c.membersPost && !i.challengeId) throw new ForbiddenException({ code: 'TEAM_POSTS', message: 'Only the team writes posts here. You can comment on them.' }); }
  const photo = i.photoId ? await tx.communityPhoto.findFirst({ where: { id: i.photoId, postId: null, ...(v.member ? { memberId: v.member.id } : { userId: v.userId }) } }) : null;
  if (i.photoId && !photo) throw new BadRequestException({ code: 'PHOTO_GONE', message: 'Please choose the photo again' });
  if (!i.text && !photo) throw new BadRequestException({ code: 'EMPTY', message: 'Write something or add a photo' });
  const ch = i.challengeId ? await tx.communityChallenge.findFirst({ where: { id: i.challengeId, communityId: c.id } }) : null;
  if (i.challengeId) {
    if (!ch) throw gone();
    if (!v.member) throw new BadRequestException({ code: 'MEMBERS_ONLY', message: 'Only members check in' });
    if (stateOf(ch) !== 'running') throw new BadRequestException({ code: 'NOT_RUNNING', message: 'This challenge is not running now' });
    if (ch.needsPhoto && !photo) throw new BadRequestException({ code: 'NEEDS_PHOTO', message: 'This challenge asks for a photo' });
  }
  const p = await tx.communityPost.create({ data: { tenantId: tenantId(), communityId: c.id, memberId: v.member?.id, userId: v.userId, text: i.text, challengeId: ch?.id, mailAll } });
  if (photo && !(await tx.communityPhoto.updateMany({ where: { id: photo.id, postId: null }, data: { postId: p.id } })).count) throw new BadRequestException({ code: 'PHOTO_GONE', message: 'Please choose the photo again' });
  if (v.member && ch) {
    const day = today();
    if (!(await tx.communityCheckin.createMany({ data: { tenantId: tenantId(), challengeId: ch.id, memberId: v.member.id, day: asDay(day), postId: p.id }, skipDuplicates: true })).count) throw new ConflictException({ code: 'CHECKED_IN', message: 'You have already checked in today' });
    await award(tx, v.member.id, 'checkin', `${ch.id}:${day}`);
    if ((await tx.communityCheckin.count({ where: { challengeId: ch.id, memberId: v.member.id } })) === ch.needDays) await award(tx, v.member.id, 'challenge', ch.id);
  } else if (v.member) await award(tx, v.member.id, 'post', p.id);
  return { id: p.id };
}
/** Takes a post off for good: by its author, or by the team. Returns the photo's file, to remove once this is saved. */
export async function removePost(tx: Tx, v: Viewer, id: string, ws?: string): Promise<string[]> {
  const p = await post(tx, v, id, ws);
  if (v.member && p.memberId !== v.member.id) throw new ForbiddenException({ code: 'NOT_YOURS', message: 'You can remove only what you wrote' });
  const photo = await tx.communityPhoto.findFirst({ where: { postId: id } });
  await tx.communityPhoto.deleteMany({ where: { postId: id } });
  await tx.communityPost.update({ where: { id }, data: { deletedAt: new Date(), text: '', pinnedAt: null } });
  await tx.communityReport.updateMany({ where: { postId: id, closedAt: null }, data: { closedAt: new Date(), closedById: v.userId } });
  await uncount(tx, p);
  return photo ? [photo.fileKey] : [];
}
/** A post that counts no longer: its points, the likes it got and its check-in go. */
async function uncount(tx: Tx, p: { id: string; memberId: string | null; challengeId: string | null }) {
  if (!p.memberId) return;
  await takeBack(tx, { memberId: p.memberId, OR: [{ kind: 'post', ref: p.id }, { kind: 'like', ref: { startsWith: `${p.id}:` } }] });
  const [ci] = p.challengeId ? await tx.communityCheckin.findMany({ where: { postId: p.id }, include: { challenge: true } }) : [];
  if (!ci) return;
  await tx.communityCheckin.delete({ where: { id: ci.id } });
  await takeBack(tx, { memberId: p.memberId, kind: 'checkin', ref: `${ci.challengeId}:${dayOf(ci.day)}` });
  if ((await tx.communityCheckin.count({ where: { challengeId: ci.challengeId, memberId: p.memberId } })) < ci.challenge.needDays) await takeBack(tx, { memberId: p.memberId, kind: 'challenge', ref: ci.challengeId });
}

export async function like(tx: Tx, m: CommunityMember, id: string, on: boolean) {
  const p = await post(tx, { member: m }, id);
  rateLimit(`community-like:${m.id}`, 60);
  if (p.memberId === m.id) throw new BadRequestException({ code: 'OWN_POST', message: 'You cannot like your own post' });
  const n = on ? (await tx.communityLike.createMany({ data: { tenantId: m.tenantId, postId: id, memberId: m.id }, skipDuplicates: true })).count : -(await tx.communityLike.deleteMany({ where: { postId: id, memberId: m.id } })).count;
  const { likes } = await tx.communityPost.update({ where: { id }, data: { likes: { increment: n } } });
  if (p.memberId && n > 0) await award(tx, p.memberId, 'like', `${id}:${m.id}`);
  if (p.memberId && n < 0) await takeBack(tx, { memberId: p.memberId, kind: 'like', ref: `${id}:${m.id}` });
  return { likes, liked: on };
}

// ── Comments ──

export async function comments(tx: Tx, v: Viewer, id: string, ws?: string) {
  await post(tx, v, id, ws);
  const rows = await tx.communityComment.findMany({ where: { AND: [{ postId: id }, seen(v)] }, include: { member: POST.member }, orderBy: { createdAt: 'asc' }, take: 300 });
  return rows.map((r) => ({ id: r.id, by: by(v, r), text: r.text, hidden: r.hiddenAt ? r.hiddenWhy : null, at: r.createdAt }));
}
export async function addComment(tx: Tx, v: Viewer, id: string, text: string, ws?: string) {
  if (v.member) rateLimit(`community:${v.member.id}`, 10);
  const p = await post(tx, v, id, ws);
  const c = await tx.communityComment.create({ data: { tenantId: tenantId(), postId: id, memberId: v.member?.id, userId: v.userId, text } });
  await tx.communityPost.update({ where: { id }, data: { commentCount: { increment: 1 } } });
  if (v.member) { await award(tx, v.member.id, 'comment', c.id); if (p.userId) await notify(tx, [p.userId], { type: 'comment', title: `${v.member.name} commented on your post`, body: text.slice(0, 140), link: `/app/community/${p.communityId}` }); }
  return { id: c.id };
}
const COMMENT = { post: { select: { communityId: true, community: { select: { workspaceId: true } } } } } satisfies Prisma.CommunityCommentInclude;
export async function commentFor(tx: Tx, v: Viewer, id: string, ws?: string) {
  const c = isId(id) ? await tx.communityComment.findFirst({ where: { AND: [{ id }, seen(v), { post: { deletedAt: null, ...(v.member ? { communityId: v.member.communityId } : { community: { workspaceId: ws } }) } }] }, include: COMMENT }) : null;
  if (!c) throw gone();
  return c;
}
const recount = async (tx: Tx, postId: string) => tx.communityPost.update({ where: { id: postId }, data: { commentCount: await tx.communityComment.count({ where: { postId, deletedAt: null, hiddenAt: null } }) } });
export async function removeComment(tx: Tx, v: Viewer, id: string, ws?: string) {
  const c = await commentFor(tx, v, id, ws);
  if (v.member && c.memberId !== v.member.id) throw new ForbiddenException({ code: 'NOT_YOURS', message: 'You can remove only what you wrote' });
  await tx.communityComment.update({ where: { id }, data: { deletedAt: new Date(), text: '' } });
  await tx.communityReport.updateMany({ where: { commentId: id, closedAt: null }, data: { closedAt: new Date(), closedById: v.userId } });
  if (c.memberId) await takeBack(tx, { memberId: c.memberId, kind: 'comment', ref: id });
  await recount(tx, c.postId);
}

// ── Reports ──

export async function report(tx: Tx, m: CommunityMember, community: Community, postId: string, i: z.infer<typeof ReportBody>) {
  rateLimit(`community-report:${m.id}`, 5);
  const v = { member: m }, p = await post(tx, v, postId), c = i.commentId ? await commentFor(tx, v, i.commentId) : null;
  if (c && c.postId !== postId) throw gone();
  if ((c ?? p).memberId === m.id) throw new BadRequestException({ code: 'OWN_POST', message: 'This is your own. You can remove it.' });
  const what = { postId, commentId: c?.id ?? null };
  await tx.$executeRaw`SELECT 1 FROM "CommunityPost" WHERE "id" = ${postId} FOR UPDATE`;
  if (await tx.communityReport.count({ where: { ...what, memberId: m.id } })) return { ok: true };
  await tx.communityReport.create({ data: { ...what, tenantId: m.tenantId, communityId: m.communityId, memberId: m.id, reason: i.reason } });
  const open = await tx.communityReport.count({ where: { ...what, closedAt: null } });
  // What the team wrote is theirs to judge; a few members cannot take it off.
  if (open >= COMMUNITY.hideAfterReports && !(c ?? p).userId) await hide(tx, c ? { comment: c } : { post: p }, 'reports');
  if (open === 1) {
    await notify(tx, await managersOf(tx, community.workspaceId, 'community.manage'), { type: 'reminder', title: `A ${c ? 'comment' : 'post'} was reported in ${community.name}`, body: i.reason.slice(0, 140), link: `/app/community/${m.communityId}?tab=reports` });
  }
  return { ok: true };
}
type Thing = { post: { id: string; memberId?: string | null }; comment?: undefined } | { comment: { id: string; postId: string; memberId?: string | null }; post?: undefined };
/** `why` null shows it again. Points stay with the author only while others can see it: hidden by the team takes them back. */
export async function hide(tx: Tx, x: Thing, why: 'reports' | 'team' | null) {
  const data = { hiddenAt: why ? new Date() : null, hiddenWhy: why };
  if (x.post) {
    await tx.communityPost.update({ where: { id: x.post.id }, data: { ...data, ...(why ? { pinnedAt: null } : {}) } });
    if (why === 'team' && x.post.memberId) await takeBack(tx, { memberId: x.post.memberId, OR: [{ kind: 'post', ref: x.post.id }, { kind: 'like', ref: { startsWith: `${x.post.id}:` } }] });
  } else {
    await tx.communityComment.update({ where: { id: x.comment.id }, data });
    if (why === 'team' && x.comment.memberId) await takeBack(tx, { memberId: x.comment.memberId, kind: 'comment', ref: x.comment.id });
    await recount(tx, x.comment.postId);
  }
}

// ── Challenges and the board ──

const facts = (c: CommunityChallenge) => ({ startsOn: dayOf(c.startsOn)!, days: c.days, closed: !!c.closedAt });
const stateOf = (c: CommunityChallenge) => challengeState(facts(c), today());
export async function challenges(tx: Tx, communityId: string, m?: CommunityMember) {
  const rows = await tx.communityChallenge.findMany({ where: { communityId }, orderBy: [{ startsOn: 'desc' }, { createdAt: 'desc' }], take: 50, include: { checkins: { select: { memberId: true, day: true } } } });
  return rows.map(({ checkins, ...c }) => {
    const per = new Map<string, string[]>(); for (const x of checkins) per.set(x.memberId, [...(per.get(x.memberId) ?? []), dayOf(x.day)!]);
    const mine = m && (per.get(m.id) ?? []);
    return { id: c.id, title: c.title, about: c.about, startsOn: dayOf(c.startsOn)!, endsOn: challengeEnd(facts(c)), days: c.days, needDays: c.needDays, needsPhoto: c.needsPhoto, state: stateOf(c), people: per.size, finished: [...per.values()].filter((d) => d.length >= c.needDays).length, ...(mine ? { mine: { done: mine.length, today: mine.includes(today()), finished: mine.length >= c.needDays } } : {}) };
  });
}
/** The members with the most points of the week, the month or ever. */
export async function board(tx: Tx, communityId: string, period: string | undefined, m?: CommunityMember) {
  const p = (period && period in BOARD_PERIODS ? period : 'week') as BoardPeriod, from = boardFrom(p, today());
  const sums = await tx.communityPoint.groupBy({ by: ['memberId'], where: { communityId, member: { blockedAt: null }, ...(from ? { day: { gte: asDay(from) } } : {}) }, _sum: { points: true } });
  const all = sums.map((s) => ({ id: s.memberId, points: s._sum.points ?? 0 })).sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
  const place = (n: number) => all.findIndex((x) => x.points === n) + 1, top = all.slice(0, COMMUNITY.board), mine = m && all.find((x) => x.id === m.id);
  const people = new Map((await tx.communityMember.findMany({ where: { id: { in: top.map((x) => x.id) } } })).map((x) => [x.id, x]));
  return { period: p, rows: top.map((x) => { const y = people.get(x.id)!; return { place: place(x.points), name: y.name, points: x.points, streak: meIn(y).streak, mine: x.id === m?.id }; }), me: m ? { place: mine ? place(mine.points) : null, points: mine?.points ?? 0 } : null };
}

// ── Photos ──

/** Reads the photo and keeps only the picture: no place, no camera, no notes. */
export async function takePhoto(req: Request): Promise<Buffer> {
  const bare = bareJpeg(await readUpload(req, COMMUNITY.photoBytes));
  if (!bare) throw new BadRequestException({ code: 'PHOTO_TYPE', message: 'Choose a photo (JPG)' });
  return Buffer.from(bare);
}
export async function addPhoto(tx: Tx, v: Viewer, data: Buffer) {
  const mine = v.member ? { memberId: v.member.id } : { userId: v.userId };
  if ((await tx.communityPhoto.count({ where: { ...mine, postId: null } })) >= 20) throw new BadRequestException({ code: 'TOO_MANY_PHOTOS', message: 'Too many photos without a post. Please try again tomorrow.' });
  const fileKey = `${tenantId()}/community/${randomToken(18).replace(/[^A-Za-z0-9]/g, 'x')}`;
  await storage.put(fileKey, data);
  return { id: (await tx.communityPhoto.create({ data: { tenantId: tenantId(), ...mine, fileKey } })).id };
}
export async function photoOf(tx: Tx, v: Viewer, id: string, ws?: string): Promise<string> {
  const p = isId(id) ? await tx.communityPhoto.findUnique({ where: { id } }) : null;
  if (!p?.postId) throw gone();
  await post(tx, v, p.postId, ws);
  return p.fileKey;
}
export async function sendPhoto(res: Response, key: string) {
  const data = await storage.get(key).catch(() => null);
  if (!data) throw gone();
  res.set({ 'Content-Type': 'image/jpeg', 'Content-Length': String(data.length), 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'" });
  res.end(data);
}
export { asDay, dayOf, dayPlus, today };
