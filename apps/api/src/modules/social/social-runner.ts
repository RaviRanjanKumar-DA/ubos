import { NETWORKS, postProblem, postText, SOCIAL, type Network } from '@ubos/shared';
import { decrypt } from '../../auth/crypto';
import { tenantFeatures } from '../../common/auth-for';
import { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { PostError, publish, type Posted } from './networks';

const MINUTE = 60_000, DAY = 86_400_000, AT_ONCE = 5;
const ended = (state: string, set: Record<string, unknown> = {}) => ({ state, startedAt: null, ...set });

/**
 * Sends posts at their time. A post is marked "sending" before the network is asked, and never sent twice by itself:
 * when no clear answer comes, a person looks whether it is there.
 */
export class SocialRunner {
  constructor(private db: DbService) {}

  async run() {
    const now = new Date();
    const ids = await this.db.tenant(async (tx) => {
      const stuck = await tx.socialPostTarget.findMany({ where: { state: 'sending', startedAt: { lt: new Date(now.getTime() - 10 * MINUTE) } }, include: { post: true }, take: 50 });
      for (const s of stuck) {
        await tx.socialPostTarget.update({ where: { id: s.id }, data: ended('unsure', { error: 'UBOS stopped while posting' }) });
        await this.tell(tx, s, `Look if your post is on ${NETWORKS[s.network as Network].label}`, 'UBOS could not see whether it was posted.');
      }
      await this.warn(tx, now);
      const due = await tx.socialPostTarget.findMany({ where: { state: 'waiting', post: { publishAt: { lte: now } } }, orderBy: { post: { publishAt: 'asc' } }, take: AT_ONCE, select: { id: true } });
      return due.length && (await tenantFeatures(tx)).features.has('svc.social') ? due.map((d) => d.id) : [];
    });
    // Instagram can take most of a minute, and other work waits for this: the rest goes with the next run.
    for (const id of ids) if (Date.now() - now.getTime() < 45_000) await this.one(id, now);
    return ids.length;
  }

  private async one(id: string, now: Date) {
    const job = await this.db.tenant(async (tx) => {
      if (!(await tx.socialPostTarget.updateMany({ where: { id, state: 'waiting' }, data: { state: 'sending', startedAt: now } })).count) return null;
      const t = await tx.socialPostTarget.findUniqueOrThrow({ where: { id }, include: { post: true, account: true } }), label = NETWORKS[t.network as Network].label;
      const stop = async (state: string, title: string, body: string) => { await tx.socialPostTarget.update({ where: { id }, data: ended(state, state === 'failed' ? { error: body } : {}) }); await this.tell(tx, t, title, body); return null; };
      // A post for this morning must not appear tonight without anybody knowing.
      if (now.getTime() - t.post.publishAt!.getTime() > SOCIAL.lateHours * 60 * MINUTE) return stop('failed', `Not posted on ${label}`, 'Its time had passed long ago. Choose a new time.');
      if (!t.accountId) return stop('todo', `Time to post on ${label}`, t.post.text.slice(0, 140));
      if (!t.account?.tokenEncrypted || t.account.status !== 'active') return stop('failed', `Not posted on ${label}`, 'The account is not connected any more. Connect it again.');
      const found = await tx.socialPhoto.findMany({ where: { id: { in: t.post.photoIds } } }), photos = t.post.photoIds.map((p) => found.find((f) => f.id === p)).filter((p) => !!p);
      if (photos.length !== t.post.photoIds.length || postProblem(t.network as Network, { text: t.post.text, link: t.post.link, photos })) return stop('failed', `Not posted on ${label}`, `The post does not fit ${label}. Open it and correct it.`);
      return { t, label, photos, token: decrypt(t.account.tokenEncrypted) };
    });
    if (!job) return;
    const { t, label, photos, token } = job, network = t.network as Network;
    let done: Posted | null = null, error: PostError | null = null;
    try { done = await publish[network]({ account: { externalId: t.account!.externalId, token }, text: postText(network, { text: t.post.text, link: t.post.link, photos }), link: t.post.link, photos }); } catch (e) { error = e instanceof PostError ? e : new PostError('silent', e instanceof Error ? e.message : String(e)); }
    await this.db.tenant(async (tx) => {
      if (done) {
        await tx.socialPostTarget.update({ where: { id }, data: ended('posted', { externalId: done.externalId, url: done.url, postedAt: new Date(), error: null }) });
        await this.db.audit(tx, { workspaceId: t.post.workspaceId, entity: 'social_post', entityId: t.postId, action: 'social_post.posted', newValue: { network, account: t.account!.name, url: done.url } });
        return;
      }
      const unsure = error!.kind === 'silent';
      await tx.socialPostTarget.update({ where: { id }, data: ended(unsure ? 'unsure' : 'failed', { error: error!.message }) });
      if (error!.kind === 'signin') await tx.socialAccount.update({ where: { id: t.accountId! }, data: { status: 'expired', lastError: error!.message } });
      await this.tell(tx, t, unsure ? `Look if your post is on ${label}` : `Not posted on ${label}`, error!.message);
    });
  }

  /** LinkedIn ends a sign-in after about 60 days; whoever connected it hears about it five days before. */
  private async warn(tx: Parameters<Parameters<DbService['tenant']>[0]>[0], now: Date) {
    for (const a of await tx.socialAccount.findMany({ where: { status: 'active', warnedAt: null, expiresAt: { lt: new Date(now.getTime() + 5 * DAY) } }, take: 20 })) {
      await tx.socialAccount.update({ where: { id: a.id }, data: { warnedAt: now } });
      await notify(tx, [a.connectedById], { type: 'reminder', title: `Connect ${NETWORKS[a.network as Network].label} again soon`, body: `The sign-in of ${a.name} ends in a few days. Posts planned after that would not go out.`, link: '/app/social' });
    }
  }

  private tell(tx: Parameters<Parameters<DbService['tenant']>[0]>[0], t: { post: { createdById: string; updatedById: string; id: string } }, title: string, body: string) {
    return notify(tx, [...new Set([t.post.createdById, t.post.updatedById])], { type: 'reminder', title, body, link: `/app/social?post=${t.post.id}` });
  }
}
