import { daysSince, lessonStates } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { tenantId } from '../../common/context';
import { istDate } from '../../common/ist';
import { Mailer } from '../../auth/mailer';
import { webBase } from '../connected/providers';
import { COURSE_INCLUDE, lessonsOf, liveAccess, openedBetween, startsOf, stepsOf } from './course-core';

/** After 9 AM in India: one email to each student whose course opened new lessons today (only courses that ask for it). */
export class CourseReminders {
  private ran = new Map<string, string>();
  constructor(private db: DbService, private mailer: Mailer) {}

  async run(t: { slug: string; name: string }, force: boolean) {
    const now = new Date(), today = istDate(now);
    const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }));
    if (!force && (hour < 9 || this.ran.get(tenantId()) === today)) return 0;
    const mails = await this.db.tenant(async (tx) => {
      const courses = await tx.course.findMany({ where: { isPublished: true, emailNew: true, pace: { not: 'all' } }, include: COURSE_INCLUDE });
      if (!courses.length || !(await tx.portalSetting.findFirst({ where: { isEnabled: true, showAccess: true }, select: { id: true } }))) return [];
      const out: { to: string; subject: string; text: string }[] = [];
      for (const c of courses) {
        const lessons = lessonsOf(c);
        const access = await tx.customerAccess.findMany({ where: { AND: [{ packageId: c.packageId, customer: { erasedAt: null } }, liveAccess(now)] }, distinct: ['customerId'], select: { customer: { select: { id: true, name: true, email: true, emailOptOut: true } } }, take: 20_000 });
        const ids = access.map((a) => a.customer.id);
        const [starts, steps, sent] = await Promise.all([startsOf(tx, c.packageId, ids), stepsOf(tx, lessons, ids), tx.courseStudent.findMany({ where: { courseId: c.id, customerId: { in: ids } } })]);
        const mailed = new Map(sent.map((s) => [s.customerId, s.mailedDay]));
        for (const { customer: s } of access) {
          const start = starts.get(s.id)!, day = daysSince(start, now);
          // Someone met for the first time hears only about today, not about everything that opened before.
          const from = mailed.get(s.id) ?? Math.max(0, day - 1);
          const opened = openedBetween(c, lessons, from, day);
          if (!opened.length) continue;
          const claim = mailed.has(s.id)
            ? await tx.courseStudent.updateMany({ where: { courseId: c.id, customerId: s.id, mailedDay: from }, data: { mailedDay: day } })
            : await tx.courseStudent.createMany({ data: { tenantId: tenantId(), courseId: c.id, customerId: s.id, mailedDay: day }, skipDuplicates: true });
          if (!claim.count || !s.email || s.emailOptOut) continue;
          const mine = steps(s.id), states = lessonStates(c, lessons, mine.done, mine.seen, start, now);
          const fresh = opened.filter((l) => states.get(l.id)!.open && !mine.seen.has(l.id));
          if (!fresh.length) continue;
          const name = c.package.name;
          out.push({ to: s.email, subject: `New in ${name}: ${fresh[0].title}${fresh.length > 1 ? ` and ${fresh.length - 1} more` : ''}`.replace(/[\r\n]+/g, ' '), text: [`Hello ${s.name},`, '', `New in ${name} today:`, ...fresh.slice(0, 20).map((l) => `- ${l.title}`), '', `Open it here: ${webBase()}/portal/${t.slug}?tab=courses`, '', t.name].join('\n') });
        }
      }
      return out;
    }, { timeoutMs: 60_000 });
    this.ran.set(tenantId(), today);
    for (const m of mails) await this.mailer.send(m.to, m.subject, m.text).catch(() => undefined);
    return mails.length;
  }
}
