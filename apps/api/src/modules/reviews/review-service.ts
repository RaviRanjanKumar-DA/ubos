import type { Prisma } from '@ubos/database';
import { REVIEW_REST_DAYS, reviewAskText } from '@ubos/shared';
import { randomToken, sha256 } from '../../auth/crypto';
import type { Mailer } from '../../auth/mailer';
import { tenantFeatures } from '../../common/auth-for';
import { tenantId, type TenantInfo } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { apiBase } from '../connected/providers';
import { openProfile, ProfileError } from './google-profile';

type Setup = Prisma.ReviewSetupGetPayload<object>;
const HOUR = 3_600_000, DAY = 24 * HOUR, PER_RUN = 50, MAX_PAGES = 40;

/** A link of its own per customer, so it is known that it was opened. It leads straight to Google, for everyone alike. */
export function askLink(org: string) {
  const token = randomToken(18);
  return { url: `${apiBase()}/public/review/${encodeURIComponent(org)}/${token}`, data: { status: 'sent', tokenHash: sha256(token), sentAt: new Date() } };
}

/** Asking customers for Google reviews and keeping a copy of the reviews (8.27). */
export class ReviewService {
  constructor(private db: DbService, private mailer: Mailer) {}

  mail(org: TenantInfo, to: string, name: string, intro: string | null, url: string) {
    return this.mailer.send(to, `${org.name}: how was your experience?`, `Hello ${name},\n\n${reviewAskText(org.name, intro)}\n\n${url}\n\nThank you,\n${org.name}`, undefined, { fromName: org.name });
  }

  /** Runs every minute for each organization. */
  async run(org: TenantInfo, force: boolean) {
    if (!(await this.db.tenant(async (tx) => (await tx.reviewSetup.count()) && (await tenantFeatures(tx)).features.has('svc.reviews')))) return;
    await this.sendDue(org);
    const due = await this.db.tenant(async (tx) => {
      await tx.googleReview.deleteMany({ where: { seenAt: { lt: new Date(Date.now() - 30 * DAY) } } }); // Google allows a copy for 30 days
      return tx.reviewSetup.findMany({ where: { googleStatus: 'active', ...(force ? {} : { OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(Date.now() - HOUR) } }] }) }, take: 5 });
    });
    for (const s of due) await this.sync(s).catch(() => undefined); // the page shows why
  }

  private async sendDue(org: TenantInfo) {
    const due = await this.db.tenant(async (tx) => {
      const rows = await tx.reviewRequest.findMany({ where: { status: 'queued', sendAt: { lte: new Date() } }, orderBy: { sendAt: 'asc' }, take: PER_RUN, include: { customer: true } });
      const setups = rows.length ? await tx.reviewSetup.findMany({ where: { workspaceId: { in: rows.map((r) => r.workspaceId) } } }) : [], out: { id: string; to: string; name: string; intro: string | null; url: string }[] = [];
      for (const r of rows) {
        const c = r.customer, s = setups.find((x) => x.workspaceId === r.workspaceId);
        const problem = !s?.reviewUrl || (!s.onTicketResolved && !s.onProcessCompleted) ? 'Asking was switched off'
          : c.erasedAt || c.mergedIntoId ? 'The customer record is no longer in use' : !c.email ? 'No email address' : c.emailOptOut ? 'The customer does not want emails'
          // Somebody may have asked by hand while this waited.
          : await tx.reviewRequest.count({ where: { workspaceId: r.workspaceId, customerId: r.customerId, status: 'sent', createdAt: { gt: new Date(Date.now() - REVIEW_REST_DAYS * DAY) } } }) ? 'Already asked' : null;
        const link = askLink(org.slug);
        // The status is part of the condition, so two runs at once cannot send twice.
        const claimed = await tx.reviewRequest.updateMany({ where: { id: r.id, status: 'queued' }, data: problem ? { status: 'skipped', problem } : link.data });
        if (!problem && claimed.count) out.push({ id: r.id, to: c.email!, name: c.name, intro: s!.intro, url: link.url });
      }
      return out;
    });
    for (const d of due) try { await this.mail(org, d.to, d.name, d.intro, d.url); } catch { await this.failed(d.id); }
  }
  failed(id: string) { return this.db.tenant((tx) => tx.reviewRequest.updateMany({ where: { id, status: 'sent' }, data: { status: 'failed', problem: 'The email could not be sent' } })); }

  /** Opens the Google profile of a business line; what goes wrong is kept, so the page can say it. */
  async profile<T>(s: Setup, job: (p: Awaited<ReturnType<typeof openProfile>>) => Promise<T>): Promise<T> {
    try {
      const p = await openProfile(s.tokensEncrypted!);
      if (p.renewed) await this.db.tenant((tx) => tx.reviewSetup.updateMany({ where: { id: s.id, tokensEncrypted: s.tokensEncrypted }, data: { tokensEncrypted: p.renewed } }));
      return await job(p);
    } catch (e) {
      const known = e instanceof ProfileError ? e : new ProfileError('other', 'Google did not answer');
      await this.db.tenant(async (tx) => {
        await tx.reviewSetup.updateMany({ where: { id: s.id, tokensEncrypted: { not: null } }, data: { lastError: known.message, lastSyncAt: new Date(), ...(known.kind === 'signin' ? { googleStatus: 'expired' } : {}) } });
        if (known.kind === 'signin' && s.googleStatus === 'active' && s.connectedById) await notify(tx, [s.connectedById], { type: 'reminder', title: 'Connect Google again', body: 'New Google reviews cannot be read until then.', link: '/app/reviews' });
      });
      throw known;
    }
  }

  /** The newest page every hour, everything once a day. Only a complete reading may remove a review from the copy. */
  sync(s: Setup) {
    return this.profile(s, async (p) => {
      const start = new Date(), full = !s.lastFullAt || start.getTime() - s.lastFullAt.getTime() > DAY - HOUR;
      let page: string | undefined, n = 0, last: Awaited<ReturnType<typeof p.reviews>>;
      const fresh: { stars: number; reviewer: string | null }[] = [];
      do {
        last = await p.reviews(s.location!, page);
        const list = last.list;
        await this.db.tenant(async (tx) => {
          // Another place may have been chosen while Google was answering.
          if (!(await tx.reviewSetup.count({ where: { id: s.id, location: s.location, googleStatus: 'active' } }))) throw new ProfileError('other', 'The connection was changed');
          const known = new Set((await tx.googleReview.findMany({ where: { workspaceId: s.workspaceId, reviewId: { in: list.map((r) => r.reviewId) } }, select: { reviewId: true } })).map((r) => r.reviewId));
          for (const { reviewId, ...r } of list) {
            const key = { tenantId: tenantId(), workspaceId: s.workspaceId, reviewId };
            await tx.googleReview.upsert({ where: { tenantId_workspaceId_reviewId: key }, create: { ...key, ...r, seenAt: start }, update: { ...r, seenAt: start } });
            if (!known.has(reviewId)) fresh.push(r);
          }
        });
        page = last.next;
      } while (page && full && ++n < MAX_PAGES);
      await this.db.tenant(async (tx) => {
        if (full && !page) await tx.googleReview.deleteMany({ where: { workspaceId: s.workspaceId, seenAt: { lt: start } } });
        await tx.reviewSetup.update({ where: { id: s.id }, data: { lastSyncAt: new Date(), ...(full ? { lastFullAt: start } : {}), lastError: null, averageRating: last.average, totalReviews: last.total } });
        if (!s.lastFullAt || !fresh.length) return; // the first reading brings old reviews: no news
        const people = await tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: s.workspaceId }, { workspaceId: null }], role: { permissions: { some: { isDeny: false, permission: { key: 'marketing.manage' } } } } } } }, select: { id: true } });
        const low = fresh.filter((f) => f.stars <= 3).length;
        await notify(tx, people.map((u) => u.id), { type: 'rating', title: fresh.length === 1 ? `New Google review: ${fresh[0].stars} ${fresh[0].stars === 1 ? 'star' : 'stars'}` : `${fresh.length} new Google reviews`, body: low ? `${low} with 3 stars or fewer. A quick, kind reply helps.` : 'A short reply shows that you read them.', link: '/app/reviews' });
      });
      return { ok: true, fresh: fresh.length };
    });
  }
}
