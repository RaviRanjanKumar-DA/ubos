import { Mailer } from '../../auth/mailer';
import { tenantId } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { licensed } from '../../common/auth-for';
import { storage } from '../../common/storage';
import { liveAccess } from '../courses/course-core';
import { appBase } from '../../common/addresses';

const BATCH = 100;
/** Sends a post of the team to the members by mail, a part at a time, and once an hour forgets photos that got no post. */
export class CommunityRunner {
  private last = new Map<string, number>();
  constructor(private db: DbService, private mailer: Mailer) {}

  async run(t: { slug: string; name: string }, force: boolean) {
    const id = tenantId(), now = new Date();
    if (force || now.getTime() - (this.last.get(id) ?? 0) >= 3_600_000) {
      this.last.set(id, now.getTime());
      const keys = await this.db.tenant(async (tx) => {
        const old = await tx.communityPhoto.findMany({ where: { postId: null, createdAt: { lt: new Date(now.getTime() - 86_400_000) } }, take: 500 });
        await tx.communityPhoto.deleteMany({ where: { id: { in: old.map((p) => p.id) }, postId: null } });
        return old.map((p) => p.fileKey);
      });
      for (const k of keys) await storage.remove(k).catch(() => undefined);
    }
    const post = await this.db.tenant((tx) => tx.communityPost.findFirst({ where: { mailAll: true, mailedAt: null, deletedAt: null, hiddenAt: null, community: { isOpen: true } }, include: { community: true }, orderBy: { createdAt: 'asc' } }));
    if (!post || !(await licensed(this.db, 'svc.community'))) return;
    const c = post.community;
    const mails = await this.db.tenant(async (tx) => {
      if (!(await tx.portalSetting.findFirst({ where: { isEnabled: true }, select: { id: true } }))) return [];
      // Members who turned mails off or were blocked get none. For a community of all customers only those who have visited it.
      const no = (await tx.communityMember.findMany({ where: { communityId: c.id, OR: [{ mails: false }, { blockedAt: { not: null } }] }, select: { customerId: true } })).map((m) => m.customerId);
      const joined = c.forAll ? (await tx.communityMember.findMany({ where: { communityId: c.id, customerId: { gt: post.mailedTo ?? '' } }, orderBy: { customerId: 'asc' }, take: BATCH, select: { customerId: true } })).map((m) => m.customerId) : null;
      const rows = joined ?? (await tx.customerAccess.findMany({ where: { AND: [{ packageId: { in: c.packageIds }, customerId: { gt: post.mailedTo ?? '' } }, liveAccess(now)] }, distinct: ['customerId'], orderBy: { customerId: 'asc' }, take: BATCH, select: { customerId: true } })).map((a) => a.customerId);
      const people = await tx.customer.findMany({ where: { id: { in: rows.filter((r) => !no.includes(r)) }, erasedAt: null, emailOptOut: false, email: { not: null } }, select: { name: true, email: true } });
      const claim = await tx.communityPost.updateMany({ where: { id: post.id, mailedTo: post.mailedTo, mailedAt: null }, data: { ...(rows.length ? { mailedTo: rows[rows.length - 1] } : {}), ...(rows.length < BATCH ? { mailedAt: now } : {}) } });
      return claim.count ? people : [];
    });
    const first = post.text.split('\n')[0].slice(0, 80) || 'A new photo';
    for (const p of mails) await this.mailer.send(p.email!, `${c.name}: ${first}`.replace(/[\r\n]+/g, ' '), [`Hello ${p.name},`, '', post.text.slice(0, 1500) || 'There is a new photo for you.', '', `Read it and answer: ${appBase()}/portal/${t.slug}?tab=community`, '', 'You get this mail as a member of our community. You can turn these mails off there.', t.name].join('\n'), undefined, { fromName: t.name }).catch(() => undefined);
  }
}
