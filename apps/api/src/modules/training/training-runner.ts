import { trainingReminder } from '@ubos/shared';
import { Mailer } from '../../auth/mailer';
import { tenantId } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { istDate } from '../../common/ist';
import { licensed } from '../../common/auth-for';
import { notify } from '../../common/notify';
import { webBase } from '../connected/providers';
import { applyRules, dayOut } from './training-core';

/** Every hour: new people get the courses of their group. After 9 AM: a word before the last day, and one after it. */
export class TrainingRunner {
  private last = new Map<string, number>();
  constructor(private db: DbService, private mailer: Mailer) {}

  async run(t: { name: string }, force: boolean) {
    const id = tenantId(), now = new Date();
    if (!force && now.getTime() - (this.last.get(id) ?? 0) < 3_600_000) return;
    this.last.set(id, now.getTime());
    if (!(await licensed(this.db, 'svc.training'))) return;
    const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })), today = istDate(now);
    const mails = await this.db.tenant(async (tx) => {
      await applyRules(tx);
      if (!force && hour < 9) return [];
      const rows = await tx.trainingPerson.findMany({ where: { removedAt: null, finishedAt: null, dueOn: { not: null }, told: { lt: 2 }, course: { isPublished: true } }, include: { course: { select: { package: { select: { name: true } } } } }, take: 5_000 });
      const users = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) }, isActive: true }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
      const out: { to: string; subject: string; text: string }[] = [], late = new Map<string, { to: string; courseId: string; course: string; names: string[] }>();
      for (const r of rows) {
        const u = users.get(r.userId), due = dayOut(r.dueOn)!, step = trainingReminder(due, r.told, today);
        if (!u || !step || !(await tx.trainingPerson.updateMany({ where: { id: r.id, told: r.told }, data: { told: step } })).count) continue;
        const course = r.course.package.name, day = due.split('-').reverse().join('-'), title = step === 1 ? `Please finish by ${day}: ${course}` : `Your training is late: ${course}`;
        await notify(tx, [u.id], { type: 'reminder', title, link: '/app/training' });
        if (u.email) out.push({ to: u.email, subject: title.replace(/[\r\n]+/g, ' '), text: [`Hello ${u.name},`, '', step === 1 ? `The last day for your training "${course}" is ${day}.` : `Your training "${course}" was to be finished by ${day}.`, '', `Open it here: ${webBase()}/app/training`, '', t.name].join('\n') });
        if (step === 2) { const k = `${r.assignedById}:${r.courseId}`, l = late.get(k) ?? { to: r.assignedById, courseId: r.courseId, course, names: [] }; l.names.push(u.name); late.set(k, l); }
      }
      for (const l of late.values()) await notify(tx, [l.to], { type: 'reminder', title: `Training is late: ${l.course}`, body: l.names.slice(0, 5).join(', ') + (l.names.length > 5 ? ` and ${l.names.length - 5} more` : ''), link: `/app/training/${l.courseId}` });
      return out;
    }, { timeoutMs: 60_000 });
    for (const m of mails) await this.mailer.send(m.to, m.subject, m.text).catch(() => undefined);
  }
}
