import { z } from 'zod';
import type { Response } from 'express';
import type { Community } from '@prisma/client';
import type { Tx } from '@ubos/database';
import { challengeEnd, COMMUNITY } from '@ubos/shared';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { storage } from '../../common/storage';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import type { Request } from 'express';
import * as core from './community-core';

const uuid = z.string().uuid(), Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), 'Choose a day');
const Settings = z.object({ name: z.string().trim().min(2).max(80), about: z.string().trim().max(1000).default(''), forAll: z.boolean().default(false), packageIds: z.array(uuid).max(200).default([]), membersPost: z.boolean().default(true), isOpen: z.boolean().default(false) }).strict();
const Write = core.PostBody.omit({ challengeId: true }).extend({ mailAll: z.boolean().default(false) }).strict();
const Challenge = z.object({ title: z.string().trim().min(3).max(120), about: z.string().trim().max(2000).default(''), startsOn: Day, days: z.number().int().min(1).max(COMMUNITY.maxDays), needDays: z.number().int().min(1).max(COMMUNITY.maxDays), needsPhoto: z.boolean().default(false) }).strict();

/** Communities of a business line, for the people who look after them (8.31). Customers come in through the portal. */
export class CommunityController {
  constructor(private db: DbService) {}
  private get me(): core.Viewer { return { userId: auth().userId }; }

  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.community.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { members: true, posts: { where: { deletedAt: null } } } } } });
      const open = await tx.communityReport.groupBy({ by: ['communityId'], where: { communityId: { in: rows.map((r) => r.id) }, closedAt: null }, _count: true });
      return { portal: !!(await tx.portalSetting.findFirst({ where: { isEnabled: true }, select: { id: true } })), communities: rows.map((c) => ({ id: c.id, name: c.name, isOpen: c.isOpen, members: c._count.members, posts: c._count.posts, reports: open.find((o) => o.communityId === c.id)?._count ?? 0 })), products: await this.products(tx, ws) };
    });
  }
  create(body: unknown) {
    const i = parse(Settings, body), ws = this.ws();
    return this.db.tenant(async (tx) => {
      await this.check(tx, ws, i);
      const c = await tx.community.create({ data: { ...i, tenantId: tenantId(), workspaceId: ws, createdById: auth().userId } });
      await this.note(tx, c, 'community.created', i);
      return { id: c.id };
    });
  }
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.community(tx, id);
      const [members, reports, products, line] = await Promise.all([tx.communityMember.count({ where: { communityId: id } }), tx.communityReport.count({ where: { communityId: id, closedAt: null } }), this.products(tx, c.workspaceId), tx.workspace.findUnique({ where: { id: c.workspaceId }, select: { name: true } })]);
      return { id, name: c.name, about: c.about, forAll: c.forAll, packageIds: c.packageIds, membersPost: c.membersPost, isOpen: c.isOpen, members, reports, products, team: line?.name ?? '', challenges: await core.challenges(tx, id) };
    });
  }
  update(id: string, body: unknown) {
    const i = parsePatch(Settings.partial(), body);
    return this.db.tenant(async (tx) => {
      const c = await this.community(tx, id);
      await this.check(tx, c.workspaceId, { ...c, ...i });
      await tx.community.update({ where: { id }, data: i });
      await this.note(tx, c, 'community.changed', i, Object.fromEntries(Object.keys(i).map((k) => [k, c[k as keyof Community]])));
      return { ok: true };
    });
  }

  // ── Posts ──
  feed(id: string, q: { before?: string; challengeId?: string }) { return this.db.tenant(async (tx) => { await this.community(tx, id); return core.feed(tx, this.me, id, q); }); }
  write(id: string, body: unknown) {
    const { mailAll, ...i } = parse(Write, body);
    return this.db.tenant(async (tx) => {
      const c = await this.community(tx, id);
      if (mailAll && !c.isOpen) throw new BadRequestException({ code: 'NOT_OPEN', message: 'Open the community first, then members can read the post' });
      const r = await core.addPost(tx, this.me, c, { ...i, challengeId: null }, mailAll);
      await this.note(tx, c, 'community.team_post', { postId: r.id, mailAll });
      return r;
    });
  }
  async addPhoto(id: string, req: Request) {
    await this.db.tenant((tx) => this.community(tx, id));
    rateLimit(`community-photo:${auth().userId}`, 20);
    const data = await core.takePhoto(req);
    return this.db.tenant((tx) => core.addPhoto(tx, this.me, data));
  }
  async photo(id: string, res: Response) { return core.sendPhoto(res, await this.db.tenant((tx) => core.photoOf(tx, this.me, id, this.ws()))); }
  changePost(id: string, body: unknown) {
    const i = parse(z.object({ pinned: z.boolean().optional(), hidden: z.boolean().optional() }).strict(), body);
    return this.db.tenant(async (tx) => {
      const p = await core.postFor(tx, this.me, id, this.ws());
      if (i.hidden !== undefined) await this.setHidden(tx, { post: p }, i.hidden, p.communityId);
      if (i.pinned !== undefined) {
        if (i.pinned && (i.hidden || (p.hiddenAt && i.hidden === undefined))) throw new BadRequestException({ code: 'HIDDEN', message: 'A hidden post cannot be pinned' });
        if (i.pinned && (await tx.communityPost.count({ where: { communityId: p.communityId, pinnedAt: { not: null }, id: { not: id } } })) >= 5) throw new BadRequestException({ code: 'TOO_MANY_PINS', message: 'At most 5 posts can be pinned. Take one down first.' });
        await tx.communityPost.update({ where: { id }, data: { pinnedAt: i.pinned ? new Date() : null } });
      }
      return { ok: true };
    });
  }
  async removePost(id: string) {
    const keys = await this.db.tenant(async (tx) => {
      const p = await core.postFor(tx, this.me, id, this.ws()), k = await core.removePost(tx, this.me, id, this.ws());
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'community', entityId: p.communityId, action: 'community.post_removed', newValue: { postId: id, memberId: p.memberId } });
      return k;
    });
    for (const k of keys) await storage.remove(k).catch(() => undefined);
    return { ok: true };
  }
  comments(id: string) { return this.db.tenant((tx) => core.comments(tx, this.me, id, this.ws())); }
  comment(id: string, body: unknown) { const { text } = parse(core.CommentBody, body); return this.db.tenant((tx) => core.addComment(tx, this.me, id, text, this.ws())); }
  changeComment(id: string, body: unknown) {
    const { hidden } = parse(z.object({ hidden: z.boolean() }).strict(), body);
    return this.db.tenant(async (tx) => { const c = await core.commentFor(tx, this.me, id, this.ws()); await this.setHidden(tx, { comment: c }, hidden, c.post.communityId); return { ok: true }; });
  }
  removeComment(id: string) { return this.db.tenant(async (tx) => { await core.removeComment(tx, this.me, id, this.ws()); return { ok: true }; }); }

  // ── Reports ──
  reports(id: string) {
    return this.db.tenant(async (tx) => {
      await this.community(tx, id);
      const rows = await tx.communityReport.findMany({ where: { communityId: id, closedAt: null }, orderBy: { createdAt: 'asc' }, take: 300 });
      const [posts, comments] = [await tx.communityPost.findMany({ where: { id: { in: rows.map((r) => r.postId) } }, include: { member: { select: { name: true } } } }), await tx.communityComment.findMany({ where: { id: { in: rows.flatMap((r) => r.commentId ?? []) } }, include: { member: { select: { name: true } } } })];
      const things = new Map<string, { postId: string; commentId: string | null; name: string | null; text: string; hidden: boolean; reasons: string[]; at: Date }>();
      for (const r of rows) {
        const x = r.commentId ? comments.find((c) => c.id === r.commentId) : posts.find((p) => p.id === r.postId), k = r.commentId ?? r.postId;
        if (!x) continue;
        const t = things.get(k) ?? { postId: r.postId, commentId: r.commentId, name: x.member?.name ?? null, text: x.text, hidden: !!x.hiddenAt, reasons: [], at: r.createdAt };
        t.reasons.push(r.reason); things.set(k, t);
      }
      return [...things.values()];
    });
  }
  /** Decides about a reported post or comment: it stays, or it is hidden. */
  decide(id: string, body: unknown) {
    const i = parse(z.object({ postId: uuid, commentId: uuid.nullable().default(null), keep: z.boolean() }).strict(), body);
    return this.db.tenant(async (tx) => {
      await this.community(tx, id);
      const p = await core.postFor(tx, this.me, i.postId, this.ws()), c = i.commentId ? await core.commentFor(tx, this.me, i.commentId, this.ws()) : null;
      if (p.communityId !== id || (c && c.postId !== p.id)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This is no longer here' });
      await this.setHidden(tx, c ? { comment: c } : { post: p }, !i.keep, id);
      return { ok: true };
    });
  }

  // ── Members, challenges, board ──
  members(id: string, q?: string) {
    return this.db.tenant(async (tx) => {
      await this.community(tx, id);
      const rows = await tx.communityMember.findMany({ where: { communityId: id, ...(q ? { name: { contains: q.slice(0, 60), mode: 'insensitive' } } : {}) }, orderBy: [{ points: 'desc' }, { joinedAt: 'asc' }], take: 300, include: { _count: { select: { posts: { where: { deletedAt: null } }, comments: { where: { deletedAt: null } } } } } });
      const cs = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId) } }, select: { id: true, name: true, code: true } })).map((c) => [c.id, c]));
      return rows.map((r) => ({ id: r.id, ...core.meIn(r), blocked: !!r.blockedAt, joinedAt: r.joinedAt, lastDay: core.dayOf(r.lastDay), wrote: r._count.posts + r._count.comments, customer: cs.get(r.customerId) ?? null }));
    });
  }
  block(memberId: string, body: unknown) {
    const { blocked } = parse(z.object({ blocked: z.boolean() }).strict(), body);
    return this.db.tenant(async (tx) => {
      const m = uuid.safeParse(memberId).success ? await tx.communityMember.findFirst({ where: { id: memberId, community: { workspaceId: this.ws() } }, include: { community: true } }) : null;
      if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Member not found' });
      await tx.communityMember.update({ where: { id: m.id }, data: { blockedAt: blocked ? new Date() : null } });
      await this.note(tx, m.community, blocked ? 'community.member_blocked' : 'community.member_unblocked', { customerId: m.customerId });
      return { ok: true };
    });
  }
  addChallenge(id: string, body: unknown) {
    const i = parse(Challenge, body);
    if (i.needDays > i.days) throw new BadRequestException({ code: 'NEED_DAYS', message: 'The days needed cannot be more than the days it runs' });
    if (challengeEnd(i) < core.today()) throw new BadRequestException({ code: 'DAY_OVER', message: 'This challenge would already be over' });
    return this.db.tenant(async (tx) => {
      const c = await this.community(tx, id), r = await tx.communityChallenge.create({ data: { ...i, startsOn: core.asDay(i.startsOn), tenantId: tenantId(), communityId: id, createdById: auth().userId } });
      await this.note(tx, c, 'community.challenge_added', i);
      return { id: r.id };
    });
  }
  /** The rules stand once people may have begun; only the words can change, and it can be ended early. */
  changeChallenge(id: string, body: unknown) {
    const i = parsePatch(Challenge.pick({ title: true, about: true }).extend({ closed: z.boolean() }).strict().partial(), body);
    return this.db.tenant(async (tx) => {
      const h = uuid.safeParse(id).success ? await tx.communityChallenge.findFirst({ where: { id, community: { workspaceId: this.ws() } }, include: { community: true } }) : null;
      if (!h) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Challenge not found' });
      const { closed, ...words } = i;
      await tx.communityChallenge.update({ where: { id }, data: { ...words, ...(closed === undefined ? {} : { closedAt: closed ? h.closedAt ?? new Date() : null }) } });
      await this.note(tx, h.community, 'community.challenge_changed', { challengeId: id, ...i });
      return { ok: true };
    });
  }
  board(id: string, period?: string) { return this.db.tenant(async (tx) => { await this.community(tx, id); return core.board(tx, id, period); }); }

  // ── Helpers ──
  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private products(tx: Tx, ws: string) { return tx.package.findMany({ where: { workspaceId: ws, isArchived: false, accessKind: { not: 'none' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }); }
  private async check(tx: Tx, ws: string, i: { forAll: boolean; packageIds: string[]; isOpen: boolean }) {
    const ids = [...new Set(i.packageIds)];
    if ((await tx.package.count({ where: { id: { in: ids }, workspaceId: ws } })) !== ids.length) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Choose products of this business line' });
    if (i.isOpen && !i.forAll && !ids.length) throw new BadRequestException({ code: 'NOBODY', message: 'Choose who may come in first' });
  }
  private async community(tx: Tx, id: string): Promise<Community> {
    const c = uuid.safeParse(id).success ? await tx.community.findFirst({ where: { id, workspaceId: this.ws() } }) : null;
    if (!c) throw new NotFoundException({ code: 'COMMUNITY_NOT_FOUND', message: 'Community not found' });
    return c;
  }
  /** The team's word closes the reports; the same members cannot hide it again. */
  private async setHidden(tx: Tx, x: Parameters<typeof core.hide>[1], hidden: boolean, communityId: string) {
    await core.hide(tx, x, hidden ? 'team' : null);
    await tx.communityReport.updateMany({ where: { closedAt: null, ...(x.post ? { postId: x.post.id, commentId: null } : { commentId: x.comment.id }) }, data: { closedAt: new Date(), closedById: auth().userId } });
    await this.db.audit(tx, { workspaceId: this.ws(), entity: 'community', entityId: communityId, action: hidden ? 'community.hidden' : 'community.shown', newValue: x.post ? { postId: x.post.id } : { commentId: x.comment.id } });
  }
  private note(tx: Tx, c: Community, action: string, newValue: object, oldValue?: object) { return this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'community', entityId: c.id, action, oldValue: oldValue as never, newValue: newValue as never }); }
}

const M = { perm: 'community.manage' } as const, OK = { ...M, status: 200 } as const;
export const CommunityRoutes = controller({ prefix: 'api/v1/community', feature: 'svc.community', create: (get) => new CommunityController(get(DbService)) }, (r, c) => {
  r.get('', M, () => c.list());
  r.post('', M, (req) => c.create(req.body));
  r.get('photos/:id', M, (req, res) => c.photo(param(req, 'id'), res));
  r.patch('posts/:id', M, (req) => c.changePost(param(req, 'id'), req.body));
  r.delete('posts/:id', M, (req) => c.removePost(param(req, 'id')));
  r.get('posts/:id/comments', M, (req) => c.comments(param(req, 'id')));
  r.post('posts/:id/comments', M, (req) => c.comment(param(req, 'id'), req.body));
  r.patch('comments/:id', M, (req) => c.changeComment(param(req, 'id'), req.body));
  r.delete('comments/:id', M, (req) => c.removeComment(param(req, 'id')));
  r.patch('members/:id', M, (req) => c.block(param(req, 'id'), req.body));
  r.patch('challenges/:id', M, (req) => c.changeChallenge(param(req, 'id'), req.body));
  r.get(':id', M, (req) => c.one(param(req, 'id')));
  r.patch(':id', M, (req) => c.update(param(req, 'id'), req.body));
  r.get(':id/posts', M, (req) => c.feed(param(req, 'id'), { before: query(req, 'before'), challengeId: query(req, 'challenge') }));
  r.post(':id/posts', M, (req) => c.write(param(req, 'id'), req.body));
  r.post(':id/photos', M, (req) => c.addPhoto(param(req, 'id'), req));
  r.get(':id/reports', M, (req) => c.reports(param(req, 'id')));
  r.post(':id/reports', OK, (req) => c.decide(param(req, 'id'), req.body));
  r.get(':id/members', M, (req) => c.members(param(req, 'id'), query(req, 'q')));
  r.post(':id/challenges', M, (req) => c.addChallenge(param(req, 'id'), req.body));
  r.get(':id/board', M, (req) => c.board(param(req, 'id'), query(req, 'period')));
});
