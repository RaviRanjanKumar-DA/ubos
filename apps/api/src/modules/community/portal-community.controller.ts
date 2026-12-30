import type { Request, Response } from 'express';
import type { Community, CommunityMember } from '@prisma/client';
import type { Tx } from '@ubos/database';
import { Mailer } from '../../auth/mailer';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { storage } from '../../common/storage';
import { controller, header, param, query } from '../../http/router';
import { MessagingService } from '../messaging/messaging.service';
import { PortalController } from '../portal/portal.controller';
import * as core from './community-core';

type Inside = { community: Community; member: CommunityMember };
/** A community as a customer sees it, below the portal's own sign-in. Every address names the community, and `enter` decides. */
class PortalCommunity {
  constructor(private portal: PortalController) {}
  private go<T>(req: Request, fn: (tx: Tx, customerId: string) => Promise<T>) { return this.portal.asCustomer(param(req, 'org'), header(req, 'authorization'), fn); }
  private in<T>(req: Request, fn: (tx: Tx, x: Inside) => Promise<T>) { return this.go(req, async (tx, me) => fn(tx, await core.enter(tx, me, param(req, 'id')))); }

  list(req: Request) { return this.go(req, core.myCommunities); }
  one(req: Request) {
    return this.in(req, async (tx, { community: c, member: m }) => ({ id: c.id, name: c.name, about: c.about, membersPost: c.membersPost, team: (await tx.workspace.findUnique({ where: { id: c.workspaceId }, select: { name: true } }))?.name ?? '', me: core.meIn(m), challenges: await core.challenges(tx, c.id, m) }));
  }
  change(req: Request) {
    const i = parse(core.MeBody, req.body);
    return this.in(req, async (tx, { member }) => core.meIn(await tx.communityMember.update({ where: { id: member.id }, data: i })));
  }
  feed(req: Request) { return this.in(req, (tx, { community, member }) => core.feed(tx, { member }, community.id, { before: query(req, 'before'), challengeId: query(req, 'challenge') })); }
  write(req: Request) { const i = parse(core.PostBody, req.body); return this.in(req, (tx, { community, member }) => core.addPost(tx, { member }, community, i)); }
  async remove(req: Request) {
    for (const k of await this.in(req, (tx, { member }) => core.removePost(tx, { member }, param(req, 'postId')))) await storage.remove(k).catch(() => undefined);
    return { ok: true };
  }
  async addPhoto(req: Request) {
    await this.in(req, async (_tx, { member }) => rateLimit(`community-photo:${member.id}`, 10));
    const data = await core.takePhoto(req);
    return this.in(req, (tx, { member }) => core.addPhoto(tx, { member }, data));
  }
  async photo(req: Request, res: Response) { return core.sendPhoto(res, await this.in(req, (tx, { member }) => core.photoOf(tx, { member }, param(req, 'photoId')))); }
  like(req: Request, on: boolean) { return this.in(req, (tx, { member }) => core.like(tx, member, param(req, 'postId'), on)); }
  comments(req: Request) { return this.in(req, (tx, { member }) => core.comments(tx, { member }, param(req, 'postId'))); }
  comment(req: Request) { const { text } = parse(core.CommentBody, req.body); return this.in(req, (tx, { member }) => core.addComment(tx, { member }, param(req, 'postId'), text)); }
  removeComment(req: Request) { return this.in(req, async (tx, { member }) => { await core.removeComment(tx, { member }, param(req, 'commentId')); return { ok: true }; }); }
  report(req: Request) { const i = parse(core.ReportBody, req.body); return this.in(req, (tx, { community, member }) => core.report(tx, member, community, param(req, 'postId'), i)); }
  board(req: Request) { return this.in(req, (tx, { community, member }) => core.board(tx, community.id, query(req, 'period'), member)); }
}

const OK = { status: 200 } as const;
export const PortalCommunityRoutes = controller({ prefix: 'portal/v1/:org/community', create: (get) => new PortalCommunity(new PortalController(get(DbService), get(Mailer), get(MessagingService))) }, (r, c) => {
  r.get('', {}, (req) => c.list(req));
  r.get(':id', {}, (req) => c.one(req));
  r.patch(':id/me', {}, (req) => c.change(req));
  r.get(':id/board', {}, (req) => c.board(req));
  r.get(':id/posts', {}, (req) => c.feed(req));
  r.post(':id/posts', {}, (req) => c.write(req));
  r.delete(':id/posts/:postId', {}, (req) => c.remove(req));
  r.post(':id/photos', {}, (req) => c.addPhoto(req));
  r.get(':id/photos/:photoId', {}, (req, res) => c.photo(req, res));
  r.post(':id/posts/:postId/like', OK, (req) => c.like(req, true));
  r.delete(':id/posts/:postId/like', {}, (req) => c.like(req, false));
  r.get(':id/posts/:postId/comments', {}, (req) => c.comments(req));
  r.post(':id/posts/:postId/comments', {}, (req) => c.comment(req));
  r.delete(':id/comments/:commentId', {}, (req) => c.removeComment(req));
  r.post(':id/posts/:postId/report', OK, (req) => c.report(req));
});
