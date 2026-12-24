import { addDays, countMarks, feeApplies, feeDueOn, feePeriod, feeReminderStage, fillParentBlanks, GST_RATES_BP, monthName, monthOf, nextClass, OCCASION_FIELDS, PARENT_OCCASIONS, parentEmail, type FeeKind, type ParentField, type ParentOccasion, type ParentValues, type StudentMark } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { Mailer } from '../../auth/mailer';
import { authFor, tenantFeatures } from '../../common/auth-for';
import { contextStore, ctx, tenantId, type TenantInfo } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { istDate } from '../../common/ist';
import { notify } from '../../common/notify';
import { asWorkspace } from '../../common/per-workspace';
import { scopeFilter } from '../../common/scope';
import { HttpException } from '../../http/exceptions';
import { draftInvoice, issueInvoice } from '../finance/invoices.controller';
import type { MessagingService } from '../messaging/messaging.service';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';

export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
export const optDay = (d: Date | null) => (d ? dayOf(d) : null);
export const today = () => istDate(new Date());
export const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const longDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
/** 'Sunday' = 0 … as the timetable stores it. */
export const timetable = (b: { days: number[]; startsOn: Date; endsOn: Date | null }) => ({ days: b.days, startsOn: dayOf(b.startsOn), endsOn: optDay(b.endsOn) });
export const stay = (s: { joinedOn: Date; leftOn: Date | null }) => ({ joinedOn: dayOf(s.joinedOn), leftOn: optDay(s.leftOn) });
type BatchRow = Prisma.BatchGetPayload<{ include: { package: true } }>;
type StudentRow = Prisma.BatchStudentGetPayload<object>;

// ── Telling parents ──

export interface Channels { email: boolean; templateId: string | null; fill: ParentField[] }
export type Occasions = Record<ParentOccasion, Channels>;
export const OCCASIONS = Object.keys(PARENT_OCCASIONS) as ParentOccasion[];
/** Automatic messages are off until the owner switches them on. A notice is written by hand, so its email is on. */
export async function occasionsOf(tx: Tx, workspaceId: string): Promise<Occasions> {
  const saved = ((await tx.batchSetting.findUnique({ where: { workspaceId } }))?.occasions ?? {}) as Partial<Occasions>;
  return Object.fromEntries(OCCASIONS.map((o) => [o, { email: o === 'notice', templateId: null, fill: [], ...saved[o] }])) as unknown as Occasions;
}

export interface Tell { student: { id: string; customerId: string }; values: ParentValues; key: string }
/** Puts messages in the queue. Someone without a parent, a contact, or permission is left out; the same key never goes twice. */
export async function tellParents(tx: Tx, b: { id: string; name: string; workspaceId: string }, occasion: ParentOccasion, people: Tell[], o: { sendAfter?: Date; userId?: string | null; subject?: string } = {}) {
  const how = (await occasionsOf(tx, b.workspaceId))[occasion];
  const template = how.templateId ? await tx.messageTemplate.findFirst({ where: { id: how.templateId, isArchived: false, channel: { in: ['sms', 'whatsapp'] } } }) : null;
  if (!people.length || (!how.email && !template)) return { queued: 0, noContact: people.length };
  const ids = people.map((p) => p.student.customerId);
  const parents = new Map((await tx.studentParent.findMany({ where: { customerId: { in: ids }, canMessage: true } })).map((p) => [p.customerId, p]));
  const names = new Map((await tx.customer.findMany({ where: { id: { in: ids }, erasedAt: null }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const rows: Prisma.ParentMessageCreateManyInput[] = [];
  const reached = new Set<string>();
  for (const { student, values, key } of people) {
    const p = parents.get(student.customerId), name = names.get(student.customerId);
    if (!p || !name) continue;
    const v: ParentValues = { ...values, student: name, parent: p.name, batch: b.name, organization: ctx().tenant!.name };
    const base = { tenantId: tenantId(), batchId: b.id, studentId: student.id, occasion, sendAfter: o.sendAfter ?? new Date(), createdById: o.userId ?? null };
    if (how.email && p.email) { rows.push({ ...base, channel: 'email', to: p.email, ...parentEmail(occasion, v, o.subject), key: `${key}:email` }); reached.add(student.id); }
    if (template && p.mobile) {
      const params = fillParentBlanks(how.fill, v);
      let i = 0;
      const body = template.channel === 'sms' ? template.body.replace(/\{#var#\}/gi, () => params[i++] ?? '') : template.body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '');
      rows.push({ ...base, channel: template.channel, to: p.mobile, body, templateId: template.id, params, key: `${key}:phone` }); reached.add(student.id);
    }
  }
  const made = rows.length ? (await tx.parentMessage.createMany({ data: rows, skipDuplicates: true })).count : 0;
  return { queued: made, noContact: people.length - reached.size };
}

const PER_RUN = 50;
/** Sends what is waiting, a few at a time. */
async function sendDue(db: DbService, mailer: Mailer, sms: MessagingService, wa: WhatsAppService, org: TenantInfo) {
  const rows = await db.tenant((tx) => tx.parentMessage.findMany({ where: { status: 'queued', sendAfter: { lte: new Date() } }, orderBy: { sendAfter: 'asc' }, take: PER_RUN, include: { student: { select: { customerId: true } } } }));
  for (const m of rows) {
    // Claimed first, so two runs at once cannot send it twice; a parent who said stop meanwhile gets nothing.
    const go = await db.tenant(async (tx) => {
      const claimed = await tx.parentMessage.updateMany({ where: { id: m.id, status: 'queued' }, data: { status: 'sent', sentAt: new Date() } });
      if (!claimed.count) return false;
      if (await tx.studentParent.count({ where: { customerId: m.student.customerId, canMessage: true } })) return true;
      await tx.parentMessage.update({ where: { id: m.id }, data: { status: 'failed', sentAt: null, error: 'Messages to this parent are switched off' } });
      return false;
    });
    if (!go) continue;
    try {
      if (m.channel === 'email') await mailer.send(m.to, m.subject!, m.body, undefined, { fromName: org.name });
      else if (m.channel === 'sms') await sms.sendSmsTo(m.templateId!, m.to, m.params);
      else await wa.sendTemplateTo(m.templateId!, m.to, m.params);
    } catch (e) {
      await db.tenant((tx) => tx.parentMessage.update({ where: { id: m.id }, data: { status: 'failed', sentAt: null, error: (e instanceof Error ? e.message : 'Failed').slice(0, 300) } }));
    }
  }
}

// ── Fees: every fee is a normal GST invoice, so payments, receipts, reminders and reports work as everywhere else ──

export const feeOf = (b: { feePaise: number }, s: { feePaise: number | null }) => s.feePaise ?? b.feePaise;
/** Makes and issues one student's bill for a month (or the one-time fee). Returns why not, in plain words, when it cannot. */
export async function billFee(db: DbService, tx: Tx, b: BatchRow, s: StudentRow, month: string): Promise<{ invoiceId: string } | { why: string } | null> {
  const kind = b.feeKind as FeeKind, paise = feeOf(b, s);
  if (kind === 'none' || paise <= 0) return null;
  if (kind === 'monthly' ? !feeApplies(timetable(b), stay(s), month) : !!s.leftOn) return null;
  const period = feePeriod(kind, month);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`batch-fee:${s.id}:${period}`}))`;
  const had = await tx.batchFee.findUnique({ where: { studentId_period: { studentId: s.id, period } } });
  if (had && (await tx.invoice.count({ where: { id: had.invoiceId, status: { not: 'cancelled' } } }))) return null;
  // The bill hangs on the student's lead, so the same people may bill it as any other invoice of that lead.
  const lead = await tx.lead.findFirst({ where: { AND: [{ id: s.leadId, workspaceId: b.workspaceId }, await scopeFilter(tx, 'finance.invoice.issue')] } });
  if (!lead) return { why: 'Their lead was deleted, or you may not bill it' };
  const gstBp = Math.round(Number(b.package.gstRate) * 100);
  if (!(GST_RATES_BP as readonly number[]).includes(gstBp)) return { why: 'The GST rate of the course is not a valid rate' };
  const description = `${b.package.name}: ${b.name} fee${kind === 'monthly' ? `, ${monthName(month)}` : ''}`.slice(0, 300);
  const due = kind === 'monthly' ? feeDueOn(month, b.feeDay, today()) : [today(), dayOf(b.startsOn)].sort()[1];
  const draft = await draftInvoice(db, tx, lead, { items: [{ description, hsnSac: null, qty: 1, unitPaise: paise, discountPaise: 0, gstBp }], dueAt: new Date(`${due}T18:29:00Z`) } as Parameters<typeof draftInvoice>[3], null);
  const inv = await issueInvoice(db, tx, draft);
  await tx.batchFee.upsert({ where: { studentId_period: { studentId: s.id, period } }, create: { tenantId: tenantId(), studentId: s.id, period, invoiceId: inv.id }, update: { invoiceId: inv.id } });
  return { invoiceId: inv.id };
}

/** Bills everyone in the batch (or the chosen ones), each in its own transaction, so one problem does not stop the rest. */
export async function billBatch(db: DbService, batchId: string, month: string, only?: string[]) {
  const { b, students, names } = await db.tenant(async (tx) => {
    const b = await tx.batch.findUniqueOrThrow({ where: { id: batchId }, include: { package: true } });
    const students = await tx.batchStudent.findMany({ where: { batchId, ...(only ? { id: { in: only } } : {}) }, orderBy: { rollNo: 'asc' } });
    return { b, students, names: new Map((await tx.customer.findMany({ where: { id: { in: students.map((s) => s.customerId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name])) };
  });
  let billed = 0;
  const problems: { name: string; why: string }[] = [];
  for (const s of students) {
    const name = names.get(s.customerId) ?? '';
    try {
      const r = await db.tenant((tx) => billFee(db, tx, b, s, month));
      if (r && 'why' in r) problems.push({ name, why: r.why });
      else if (r) billed++;
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      problems.push({ name, why: e.message });
      if ((e.getResponse() as { code?: string }).code === 'NO_BILLING_PROFILE') break; // the same for everyone
    }
  }
  return { billed, problems };
}

/** Automatic work, once a minute per organization: bills, fee reminders and the message queue. */
export class BatchRunner {
  /** Billing and reminders need a look only once an hour. */
  private looked = new Map<string, number>();
  constructor(private db: DbService, private mailer: Mailer, private sms: MessagingService, private wa: WhatsAppService) {}

  async run(org: TenantInfo, force: boolean) {
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }));
    if (force || (hour >= 9 && hour < 21 && Date.now() - (this.looked.get(org.id) ?? 0) > 3_600_000)) {
      this.looked.set(org.id, Date.now());
      const { features } = await this.db.tenant((tx) => tenantFeatures(tx));
      if (features.has('module.events') && features.has('svc.invoices')) { await this.autoBill(org); await this.feeReminders(); }
    }
    await sendDue(this.db, this.mailer, this.sms, this.wa, org);
  }

  private async autoBill(org: TenantInfo) {
    const month = monthOf(today());
    const batches = await this.db.tenant((tx) => tx.batch.findMany({ where: { autoBill: true, isArchived: false, feeKind: 'monthly' } }));
    for (const b of batches) {
      let note: string | null = null;
      // With the permissions the person has today: someone who left, or lost the right to issue bills, bills nobody.
      const active = b.autoBillById ? await this.db.tenant((tx) => tx.user.count({ where: { id: b.autoBillById!, isActive: true } })) : 0;
      const who = active ? asWorkspace(await authFor(this.db, org, b.autoBillById!), b.workspaceId) : null;
      if (!who?.permissions['finance.invoice.issue']) note = 'The person who switched on automatic bills can no longer issue invoices. Switch it on again.';
      else {
        const { problems } = await contextStore.run({ traceId: `batch-bills-${Date.now()}`, ip: null, tenant: org, auth: who }, () => billBatch(this.db, b.id, month));
        if (problems.length) note = problems.slice(0, 5).map((p) => `${p.name}: ${p.why}`).join('. ').slice(0, 500);
      }
      if (note !== b.autoBillNote) await this.db.tenant(async (tx) => {
        await tx.batch.update({ where: { id: b.id }, data: { autoBillNote: note } });
        if (note) await notify(tx, [...new Set([b.autoBillById, b.createdById].filter(Boolean) as string[])], { type: 'reminder', title: `Some fee bills were not made: ${b.name}`, body: note, link: `/app/batches/${b.id}?tab=fees` });
      });
    }
  }

  private async feeReminders() {
    const now = today();
    await this.db.tenant(async (tx) => {
      const batches = await tx.batch.findMany({ where: { isArchived: false, feeKind: { not: 'none' } }, select: { id: true, name: true, workspaceId: true } });
      for (const b of batches) {
        const how = (await occasionsOf(tx, b.workspaceId)).fee;
        if (!how.email && !how.templateId) continue;
        const fees = await tx.batchFee.findMany({ where: { student: { batchId: b.id } }, orderBy: { createdAt: 'desc' }, take: 5000, select: { invoiceId: true, student: { select: { id: true, customerId: true } } } });
        const bills = new Map((await tx.invoice.findMany({ where: { id: { in: fees.map((f) => f.invoiceId) }, status: 'issued', duePaise: { gt: 0 }, dueAt: { gte: new Date(Date.now() - 32 * 86_400_000), lte: new Date(Date.now() + 5 * 86_400_000) } }, select: { id: true, duePaise: true, dueAt: true } })).map((i) => [i.id, i]));
        const links = new Map((await tx.paymentLink.findMany({ where: { invoiceId: { in: [...bills.keys()] }, status: 'created' }, select: { invoiceId: true, url: true } })).map((l) => [l.invoiceId, l.url]));
        const people = fees.flatMap((f): Tell[] => {
          const i = bills.get(f.invoiceId), due = i && istDate(i.dueAt!), stage = due && feeReminderStage(due, now);
          return i && due && stage ? [{ student: f.student, key: `fee:${i.id}:${due}:${stage}`, values: { amount: money(i.duePaise), due: longDay(due), link: links.get(i.id) ?? undefined } }] : [];
        });
        await tellParents(tx, b, 'fee', people);
      }
    }, { timeoutMs: 60_000 });
  }
}

// ── The student's side (customer portal) ──

/** The signed-in customer's own batches. Nothing about other students or about parents' messages. */
export async function studentBatches(tx: Tx, customerId: string) {
  const now = today();
  const rows = await tx.batchStudent.findMany({ where: { customerId, leftOn: null, batch: { isArchived: false } }, include: { batch: { include: { package: { select: { name: true } } } }, marks: { include: { class: { select: { date: true, held: true } } } } } });
  const teachers = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.batch.teacherId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map(({ batch: b, marks, rollNo }) => {
    const held = marks.filter((m) => m.class.held).sort((x, y) => y.class.date.getTime() - x.class.date.getTime());
    return { id: b.id, name: b.name, course: b.package.name, rollNo, days: b.days, startTime: b.startTime, endTime: b.endTime, room: b.room, teacher: b.teacherId ? teachers.get(b.teacherId) ?? null : null, next: nextClass(timetable(b), marks.some((m) => dayOf(m.class.date) === now) ? addDays(now, 1) : now), attendance: countMarks(held.map((m) => m.mark as StudentMark)), recent: held.slice(0, 10).map((m) => ({ date: dayOf(m.class.date), mark: m.mark })) };
  });
}
/** Fields a template may use for an occasion. */
export const allowed = (o: ParentOccasion, fill: string[]) => fill.every((f) => (OCCASION_FIELDS[o] as string[]).includes(f));
