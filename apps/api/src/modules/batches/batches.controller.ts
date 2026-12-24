import { z } from 'zod';
import { addDays, BATCH_LIMITS, countMarks, daysInMonth, feeApplies, FEE_KINDS, feePeriod, inBatchOn, isClassDay, isDay, isMonth, monthOf, nextClass, normalizeMobile, STUDENT_MARKS, type FeeKind, type ParentOccasion, type StudentMark } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { rateLimit } from '../integration-runtime';
import { countBlanks } from '../messaging/messaging.service';
import { allowed, billBatch, dayOf, feeOf, longDay, OCCASIONS, occasionsOf, optDay, stay, tellParents, timetable, today } from './batch-core';

const MANAGE = 'events.manage', TEACH = 'events.checkin', SEE_MONEY = 'finance.invoice.view', BILL = 'finance.invoice.issue';
const keys = <T extends string>(o: Record<T, unknown>) => z.enum(Object.keys(o) as [T, ...T[]]);
const Text = (max: number) => z.string().trim().max(max);
const Day = z.string().refine(isDay, 'Choose a real date');
const Month = z.string().refine(isMonth, 'Choose a month');
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time').nullable();
const Rupees = z.number().int().min(0).max(100_000_000);
const Settings = z.object({
  name: Text(80).min(2), teacherId: z.string().uuid().nullable(), days: z.array(z.number().int().min(0).max(6)).max(7).transform((d) => [...new Set(d)].sort()), startTime: Time, endTime: Time, room: Text(80).nullable(),
  startsOn: Day, endsOn: Day.nullable(), capacity: z.number().int().min(1).max(BATCH_LIMITS.students).nullable(), feeKind: keys(FEE_KINDS), feePaise: Rupees, feeDay: z.number().int().min(1).max(28), autoBill: z.boolean(),
}).strict();
const Create = Settings.partial().required({ name: true, startsOn: true }).extend({ packageId: z.string().uuid() }).strict();
const Student = z.object({ rollNo: z.number().int().min(1).max(100_000), feePaise: Rupees.nullable(), joinedOn: Day, leftOn: Day.nullable() }).strict();
const Parent = z.object({
  name: Text(120).min(2), relation: Text(40).nullable().default(null), mobile: Text(20).nullable().default(null), email: z.string().trim().toLowerCase().email().max(160).nullable().default(null), canMessage: z.boolean().default(true),
  agreed: z.literal(true, { error: 'Tick that the parent agreed to get these messages' }),
}).strict();
const Attendance = z.object({ date: Day, held: z.boolean().default(true), note: Text(200).nullable().default(null), marks: z.record(z.string().uuid(), keys(STUDENT_MARKS)).default({}) }).strict();
const Notice = z.object({ subject: Text(150).min(2), message: Text(1000).min(2), students: z.array(z.string().uuid()).min(1).max(BATCH_LIMITS.students).optional() }).strict();
const How = z.object({ email: z.boolean(), templateId: z.string().uuid().nullable(), fill: z.array(z.string().max(20)).max(10) }).strict();
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
type Full = Prisma.BatchGetPayload<{ include: { package: true } }>;

/** Batches (8.13): timetable, students and parents, attendance, fee bills and messages to parents. A teacher sees only their own batches. */
export class BatchesController {
  constructor(private db: DbService) {}

  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.batch.findMany({ where: { ...this.mine(), workspaceId: ws, isArchived: false }, orderBy: { createdAt: 'desc' }, take: BATCH_LIMITS.batches, include: { package: { select: { name: true } }, _count: { select: { students: { where: { leftOn: null } } } }, classes: { where: { date: asDate(today()) }, select: { held: true } } } });
      const names = await this.names(tx, rows.map((r) => r.teacherId));
      const manage = this.can(MANAGE);
      return {
        today: today(), canManage: manage, ...(manage ? await this.choices(tx, ws) : { courses: [], teachers: [] }),
        rows: rows.map((b) => ({ id: b.id, name: b.name, course: b.package.name, teacher: names.get(b.teacherId ?? '') ?? null, days: b.days, startTime: b.startTime, endTime: b.endTime, students: b._count.students, capacity: b.capacity, next: nextClass(timetable(b), today()), classToday: isClassDay(timetable(b), today()), taken: b.classes.length > 0 })),
      };
    });
  }

  create(body: unknown) {
    const input = parse(Create, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      if (!(await tx.package.count({ where: { id: input.packageId, workspaceId: ws, isArchived: false, accessKind: 'course' } }))) throw new NotFoundException({ code: 'PACKAGE_NOT_FOUND', message: 'That course is not in this business line' });
      if ((await tx.batch.count({ where: { workspaceId: ws, isArchived: false } })) >= BATCH_LIMITS.batches) throw new BadRequestException({ code: 'TOO_MANY', message: 'Archive a batch you no longer use first' });
      const { packageId, ...rest } = input;
      const b = await tx.batch.create({ data: { ...(await this.checked(tx, rest, null)), name: input.name, startsOn: asDate(input.startsOn), packageId, tenantId: tenantId(), workspaceId: ws, createdById: auth().userId } });
      await this.note(tx, b, 'batch.created', { name: b.name });
      return { id: b.id };
    });
  }

  get(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      const manage = this.can(MANAGE), money = manage && this.can(SEE_MONEY);
      const students = await tx.batchStudent.findMany({ where: { batchId: id }, orderBy: { rollNo: 'asc' }, include: { marks: { where: { class: { held: true } }, select: { mark: true } } } });
      const ids = students.map((s) => s.customerId);
      const [people, parents, names, choices] = await Promise.all([
        tx.customer.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } }), manage ? tx.studentParent.findMany({ where: { customerId: { in: ids } } }) : [], this.names(tx, [b.teacherId]), manage ? this.choices(tx, b.workspaceId) : { courses: [], teachers: [] },
      ]);
      const c = new Map(people.map((p) => [p.id, p])), par = new Map(parents.map((p) => [p.customerId, p]));
      return {
        id, name: b.name, course: b.package.name, gstRate: Number(b.package.gstRate), teacherId: b.teacherId, teacher: names.get(b.teacherId ?? '') ?? null, ...timetable(b), startTime: b.startTime, endTime: b.endTime, room: b.room, capacity: b.capacity,
        today: today(), next: nextClass(timetable(b), today()), canManage: manage, canSeeFees: money, canBill: manage && this.can(BILL), teachers: choices.teachers,
        ...(manage ? { feeKind: b.feeKind, feePaise: b.feePaise, feeDay: b.feeDay, autoBill: b.autoBill, autoBillNote: b.autoBillNote } : {}),
        students: students.map((s) => {
          const p = par.get(s.customerId);
          return { id: s.id, rollNo: s.rollNo, code: c.get(s.customerId)?.code, name: c.get(s.customerId)?.name ?? '', ...stay(s), attendance: countMarks(s.marks.map((m) => m.mark as StudentMark)), ...(manage ? { customerId: s.customerId, feePaise: s.feePaise, parent: p ? { name: p.name, relation: p.relation, mobile: p.mobile, email: p.email, canMessage: p.canMessage } : null } : {}) };
        }),
      };
    });
  }

  update(id: string, body: unknown) {
    const input = parsePatch(Settings.partial(), body);
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      await tx.batch.update({ where: { id }, data: await this.checked(tx, input, b) });
      await this.note(tx, b, 'batch.updated', input);
      return { ok: true };
    });
  }

  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      await tx.batch.update({ where: { id }, data: { isArchived: true, autoBill: false } });
      await tx.parentMessage.deleteMany({ where: { batchId: id, status: 'queued' } });
      await this.note(tx, b, 'batch.archived', { name: b.name });
      return { ok: true };
    });
  }

  // ── Students and parents ──

  /** People who can join: those with the course, and any customer of this business line the person may see. */
  candidates(id: string, q?: string) {
    const text = parse(z.string().trim().max(80).default(''), q);
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      const inside = (await tx.batchStudent.findMany({ where: { batchId: id, leftOn: null }, select: { customerId: true } })).map((s) => s.customerId);
      const digits = text.replace(/\D/g, '');
      const rows = await tx.customer.findMany({
        where: { AND: [await this.joinable(tx, b), { id: { notIn: inside } }, text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { code: { equals: text, mode: 'insensitive' } }, { email: { contains: text, mode: 'insensitive' } }, ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : [])] } : { accessGrants: { some: { packageId: b.packageId, status: 'active' } } }] },
        orderBy: { name: 'asc' }, take: 50, select: { id: true, code: true, name: true, city: true, accessGrants: { where: { packageId: b.packageId, status: 'active' }, select: { id: true }, take: 1 } },
      });
      return rows.map(({ accessGrants, ...c }) => ({ ...c, hasCourse: accessGrants.length > 0 }));
    });
  }

  addStudents(id: string, body: unknown) {
    const input = parse(z.object({ customerIds: z.array(z.string().uuid()).min(1).max(200), joinedOn: Day.optional() }).strict(), body);
    const ids = [...new Set(input.customerIds)];
    return this.db.tenant(async (tx) => {
      // One at a time per batch, so roll numbers and the number of seats hold.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`batch:${id}`}))`;
      const b = await this.find(tx, id);
      const people = await tx.customer.findMany({ where: { AND: [await this.joinable(tx, b), { id: { in: ids } }] }, select: { id: true, leads: { where: { workspaceId: b.workspaceId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } } } });
      if (people.length !== ids.length) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Someone you chose cannot join this batch. Open the list again.' });
      const now = await tx.batchStudent.findMany({ where: { batchId: id } });
      const old = new Map(now.map((s) => [s.customerId, s])), inside = now.filter((s) => !s.leftOn).length;
      const joining = people.filter((p) => !old.get(p.id) || old.get(p.id)!.leftOn);
      this.seats(b.capacity, inside + joining.length);
      if (now.length + joining.length > BATCH_LIMITS.students * 2) throw new BadRequestException({ code: 'TOO_MANY', message: 'This batch is full. Start a new one.' });
      const joinedOn = asDate(input.joinedOn ?? [today(), dayOf(b.startsOn)].sort()[1]);
      let roll = Math.max(0, ...now.map((s) => s.rollNo));
      for (const p of joining) {
        const s = old.get(p.id);
        if (s) await tx.batchStudent.update({ where: { id: s.id }, data: { leftOn: null, leadId: p.leads[0].id } });
        else await tx.batchStudent.create({ data: { tenantId: tenantId(), batchId: id, customerId: p.id, leadId: p.leads[0].id, rollNo: ++roll, joinedOn } });
      }
      if (joining.length) await this.note(tx, b, 'batch.students_added', { count: joining.length });
      return { added: joining.length };
    });
  }

  updateStudent(id: string, studentId: string, body: unknown) {
    const input = parsePatch(Student.partial(), body);
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`batch:${id}`}))`;
      const b = await this.find(tx, id), s = await this.student(tx, id, studentId);
      if (input.feePaise !== undefined && b.autoBill && !this.can(BILL)) throw new BadRequestException({ code: 'CANNOT_BILL', message: 'Only someone who may issue invoices can do this while bills are automatic' });
      const joined = input.joinedOn ?? dayOf(s.joinedOn), left = input.leftOn === undefined ? optDay(s.leftOn) : input.leftOn;
      if (left && left < joined) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The day of leaving cannot be before the day of joining' });
      if (input.rollNo && (await tx.batchStudent.count({ where: { batchId: id, rollNo: input.rollNo, id: { not: studentId } } }))) throw new ConflictException({ code: 'ROLL_TAKEN', message: 'Another student has this roll number' });
      if (s.leftOn && left === null) this.seats(b.capacity, (await tx.batchStudent.count({ where: { batchId: id, leftOn: null } })) + 1);
      await tx.batchStudent.update({ where: { id: studentId }, data: { ...input, ...(input.joinedOn ? { joinedOn: asDate(input.joinedOn) } : {}), ...(input.leftOn !== undefined ? { leftOn: input.leftOn ? asDate(input.leftOn) : null } : {}) } as Prisma.BatchStudentUpdateInput });
      if (left) await tx.parentMessage.deleteMany({ where: { studentId, status: 'queued' } });
      await this.note(tx, b, 'batch.student_updated', { studentId, ...input });
      return { ok: true };
    });
  }

  saveParent(id: string, studentId: string, body: unknown) {
    const { agreed: _agreed, ...input } = parse(Parent, body);
    const mobile = input.mobile ? normalizeMobile(input.mobile) : null;
    if (input.mobile && !mobile) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'That mobile number is not valid' });
    if (!mobile && !input.email) throw new BadRequestException({ code: 'NO_CONTACT', message: 'Give a mobile number or an email address' });
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id), s = await this.student(tx, id, studentId);
      const data = { ...input, mobile, agreedAt: new Date(), agreedById: auth().userId };
      await tx.studentParent.upsert({ where: { customerId: s.customerId }, create: { ...data, tenantId: tenantId(), customerId: s.customerId }, update: data });
      await this.note(tx, b, 'batch.parent_saved', { studentId, canMessage: input.canMessage, agreed: true });
      return { ok: true };
    });
  }

  removeParent(id: string, studentId: string) {
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id), s = await this.student(tx, id, studentId);
      await tx.studentParent.deleteMany({ where: { customerId: s.customerId } });
      await tx.parentMessage.deleteMany({ where: { status: 'queued', student: { customerId: s.customerId } } });
      await this.note(tx, b, 'batch.parent_removed', { studentId });
      return { ok: true };
    });
  }

  // ── Attendance ──

  attendance(id: string, date?: string) {
    const day = parse(Day, date ?? today());
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      const [students, cls] = await Promise.all([this.inside(tx, id, day), tx.batchClass.findUnique({ where: { batchId_date: { batchId: id, date: asDate(day) } }, include: { marks: true } })]);
      const marks = new Map(cls?.marks.map((m) => [m.studentId, m.mark]));
      return { date: day, classDay: isClassDay(timetable(b), day), canSave: !this.closed(day), taken: !!cls, held: cls?.held ?? true, note: cls?.note ?? null, students: students.map((s) => ({ id: s.id, rollNo: s.rollNo, name: s.name, mark: marks.get(s.id) ?? null })) };
    });
  }

  /** Saves a day's attendance. Parents of absent students are told ten minutes later, so a wrong tick can still be put right. */
  saveAttendance(id: string, body: unknown) {
    const input = parse(Attendance, body);
    const why = this.closed(input.date);
    if (why) throw new BadRequestException({ code: 'DAY_CLOSED', message: why });
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`batch-class:${id}:${input.date}`}))`;
      const b = await this.find(tx, id);
      const students = await this.inside(tx, id, input.date);
      const marks = input.held ? Object.entries(input.marks) : [];
      if (marks.some(([s]) => !students.some((x) => x.id === s))) throw new ConflictException({ code: 'LIST_CHANGED', message: 'The students of this batch changed. Open the day again.' });
      if (input.held && !marks.length) throw new BadRequestException({ code: 'NO_MARKS', message: 'Mark at least one student, or say there was no class' });
      const date = asDate(input.date), data = { held: input.held, note: input.note, takenById: auth().userId };
      const cls = await tx.batchClass.upsert({ where: { batchId_date: { batchId: id, date } }, create: { ...data, tenantId: tenantId(), batchId: id, date }, update: data });
      await tx.batchMark.deleteMany({ where: { classId: cls.id } });
      if (marks.length) await tx.batchMark.createMany({ data: marks.map(([studentId, mark]) => ({ tenantId: tenantId(), classId: cls.id, studentId, mark })) });
      const absent = students.filter((s) => input.marks[s.id] === 'absent' && input.held);
      await tx.parentMessage.deleteMany({ where: { batchId: id, status: 'queued', key: { startsWith: `absent:${cls.id}:` }, studentId: { notIn: absent.map((s) => s.id) } } });
      // Old days being filled in tell nobody.
      const told = input.date >= addDays(today(), -1) ? await tellParents(tx, b, 'absent', absent.map((s) => ({ student: s, key: `absent:${cls.id}:${s.id}`, values: { date: longDay(input.date) } })), { sendAfter: new Date(Date.now() + BATCH_LIMITS.correctionMinutes * 60_000), userId: auth().userId }) : { queued: 0 };
      const { percent: _p, ...count } = countMarks(marks.map(([, m]) => m));
      await this.note(tx, b, 'batch.attendance_saved', { date: input.date, held: input.held, ...count });
      return { ok: true, messages: told.queued };
    });
  }

  register(id: string, month?: string) {
    const m = parse(Month, month ?? monthOf(today()));
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id), last = `${m}-${daysInMonth(m)}`;
      const classes = await tx.batchClass.findMany({ where: { batchId: id, date: { gte: asDate(`${m}-01`), lte: asDate(last) } }, orderBy: { date: 'asc' }, include: { marks: true } });
      const students = (await this.people(tx, id)).filter((s) => s.joinedOn <= last && (!s.leftOn || s.leftOn > `${m}-01`));
      const days = classes.map((c) => ({ date: dayOf(c.date), held: c.held, note: c.note, marks: new Map(c.marks.map((x) => [x.studentId, x.mark as StudentMark])) }));
      return {
        month: m, batch: b.name, days: days.map(({ marks: _m, ...d }) => d),
        rows: students.map((s) => { const marks = days.map((d) => d.marks.get(s.id) ?? null); return { id: s.id, rollNo: s.rollNo, name: s.name, marks, ...countMarks(marks.filter(Boolean) as StudentMark[]) }; }),
      };
    });
  }

  async registerCsv(id: string, month?: string) {
    const r = await this.register(id, month);
    const short: Record<string, string> = { present: 'P', late: 'L', absent: 'A', leave: 'V' };
    return [['Roll no', 'Student', ...r.days.map((d) => `${d.date}${d.held ? '' : ' (no class)'}`), 'Present', 'Late', 'Absent', 'On leave', 'Attendance %'], ...r.rows.map((s) => [s.rollNo, s.name, ...s.marks.map((m) => (m ? short[m] : '')), s.present, s.late, s.absent, s.leave, s.percent ?? ''])].map((l) => l.map(cell).join(',')).join('\n');
  }

  // ── Fees ──

  fees(id: string, month?: string) {
    this.managersOnly();
    const m = parse(Month, month ?? monthOf(today()));
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id), kind = b.feeKind as FeeKind, period = feePeriod(kind, m);
      const people = kind === 'none' ? [] : await this.people(tx, id);
      // The same leads the person sees on the invoices page.
      const seen = new Set((await tx.lead.findMany({ where: { AND: [{ id: { in: people.map((s) => s.leadId) } }, await scopeFilter(tx, SEE_MONEY)] }, select: { id: true } })).map((l) => l.id));
      const fees = new Map((await tx.batchFee.findMany({ where: { period, studentId: { in: people.map((s) => s.id) } } })).map((f) => [f.studentId, f.invoiceId]));
      const bills = new Map((await tx.invoice.findMany({ where: { id: { in: [...fees.values()] } }, select: { id: true, number: true, status: true, dueAt: true, totalPaise: true, duePaise: true } })).map((i) => [i.id, i]));
      const rows = people.filter((s) => seen.has(s.leadId)).flatMap((s) => {
        const i = bills.get(fees.get(s.id) ?? ''), feePaise = feeOf(b, s), live = i && i.status !== 'cancelled' ? i : null;
        const applies = kind === 'once' ? !s.leftOn : feeApplies(timetable(b), s, m);
        if (!live && !applies) return [];
        const state = !live ? (feePaise ? 'unbilled' : 'free') : live.duePaise <= 0 ? 'paid' : live.dueAt && live.dueAt < new Date() ? 'overdue' : 'due';
        return [{ id: s.id, rollNo: s.rollNo, name: s.name, feePaise, state, invoiceId: live?.id ?? null, number: live?.number ?? null, dueAt: live?.dueAt ?? null, totalPaise: live?.totalPaise ?? 0, duePaise: live ? Math.max(0, live.duePaise) : 0 }];
      });
      return { month: m, kind, rows, billedPaise: rows.reduce((n, r) => n + r.totalPaise, 0), duePaise: rows.reduce((n, r) => n + r.duePaise, 0), unbilled: rows.filter((r) => r.state === 'unbilled').length };
    });
  }

  async bill(id: string, body: unknown) {
    this.managersOnly();
    const input = parse(z.object({ month: Month, students: z.array(z.string().uuid()).min(1).max(BATCH_LIMITS.students).optional() }).strict(), body);
    if (input.month > monthOf(addDays(today(), 31))) throw new BadRequestException({ code: 'TOO_EARLY', message: 'You can bill at most one month ahead' });
    const b = await this.db.tenant((tx) => this.find(tx, id));
    if (b.feeKind === 'none') throw new BadRequestException({ code: 'NO_FEE', message: 'This batch has no fee. Set one under Settings.' });
    const out = await billBatch(this.db, id, input.month, input.students);
    if (out.billed) await this.db.tenant((tx) => this.note(tx, b, 'batch.fees_billed', { month: input.month, bills: out.billed }));
    return out;
  }

  // ── Messages to parents ──

  notice(id: string, body: unknown) {
    const input = parse(Notice, body);
    rateLimit(`batch-notice:${id}`, 10);
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      const students = (await this.people(tx, id)).filter((s) => !s.leftOn && (!input.students || input.students.includes(s.id)));
      if (!students.length) throw new BadRequestException({ code: 'NO_STUDENTS', message: 'There is nobody to send this to' });
      const key = `notice:${crypto.randomUUID()}`;
      const out = await tellParents(tx, b, 'notice', students.map((s) => ({ student: s, key: `${key}:${s.id}`, values: { message: input.message } })), { userId: auth().userId, subject: input.subject });
      if (out.queued) await this.note(tx, b, 'batch.notice_sent', { subject: input.subject, messages: out.queued });
      return out;
    });
  }

  messages(id: string) {
    return this.db.tenant(async (tx) => {
      await this.find(tx, id);
      const rows = await tx.parentMessage.findMany({ where: { batchId: id }, orderBy: { createdAt: 'desc' }, take: 200, include: { student: { select: { customerId: true } } } });
      const names = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((r) => r.student.customerId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      return rows.map((r) => ({ id: r.id, student: names.get(r.student.customerId) ?? '', occasion: r.occasion, channel: r.channel, to: r.to, subject: r.subject, body: r.body, status: r.status, error: r.error, at: r.sentAt ?? r.sendAfter }));
    });
  }

  settings() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.messageTemplate.findMany({ where: { isArchived: false, channel: { in: ['sms', 'whatsapp'] } }, orderBy: [{ channel: 'asc' }, { name: 'asc' }], take: 500, select: { id: true, channel: true, name: true, language: true, body: true } });
      return { occasions: await occasionsOf(tx, ws), templates: rows.map((r) => ({ ...r, blanks: countBlanks(r.channel, r.body) })) };
    });
  }

  saveSettings(body: unknown) {
    const input = parse(z.object({ absent: How, fee: How, notice: How }).strict(), body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      for (const o of OCCASIONS as ParentOccasion[]) {
        const how = input[o];
        if (!how.templateId) { how.fill = []; continue; }
        const t = await tx.messageTemplate.findFirst({ where: { id: how.templateId, isArchived: false, channel: { in: ['sms', 'whatsapp'] } } });
        if (!t) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Choose an active template' });
        if (how.fill.length !== countBlanks(t.channel, t.body) || !allowed(o, how.fill)) throw new BadRequestException({ code: 'VARIABLES_MISMATCH', message: `Say what fills each blank of ${t.name}` });
      }
      await tx.batchSetting.upsert({ where: { workspaceId: ws }, create: { tenantId: tenantId(), workspaceId: ws, occasions: input as Prisma.InputJsonValue }, update: { occasions: input as Prisma.InputJsonValue } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'batch_setting', entityId: ws, action: 'batch.parent_messages_changed', newValue: input });
      return { ok: true };
    });
  }

  // ── Helpers ──

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }
  private can(perm: typeof MANAGE | typeof SEE_MONEY | typeof BILL) { return !!auth().permissions[perm]; }
  /** Fees need the money permission and the right to manage batches. */
  private managersOnly() { if (!this.can(MANAGE)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have permission for this' }); }
  private mine(): Prisma.BatchWhereInput { return this.can(MANAGE) ? {} : { teacherId: auth().userId }; }
  private async find(tx: Tx, id: string): Promise<Full> {
    const b = await tx.batch.findFirst({ where: { ...this.mine(), id, workspaceId: this.ws(), isArchived: false }, include: { package: true } });
    if (!b) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Batch not found' });
    return b;
  }
  private async student(tx: Tx, batchId: string, id: string) {
    const s = await tx.batchStudent.findFirst({ where: { id, batchId } });
    if (!s) throw new NotFoundException({ code: 'STUDENT_NOT_FOUND', message: 'Student not found' });
    return s;
  }
  private seats(capacity: number | null, want: number) {
    if (want > (capacity ?? BATCH_LIMITS.students)) throw new ConflictException({ code: 'BATCH_FULL', message: `This batch has ${capacity ?? BATCH_LIMITS.students} seats` });
  }
  /** Attendance is for today and before; a teacher can go back a week, someone who manages batches any day. */
  private closed(day: string) {
    if (day > today()) return 'Attendance cannot be taken for a day that has not come yet';
    return !this.can(MANAGE) && day < addDays(today(), -BATCH_LIMITS.teacherDays) ? `Ask a manager to change attendance older than ${BATCH_LIMITS.teacherDays} days` : null;
  }
  private async joinable(tx: Tx, b: Full): Promise<Prisma.CustomerWhereInput> {
    const here = { workspaceId: b.workspaceId, deletedAt: null };
    return { mergedIntoId: null, erasedAt: null, leads: { some: here }, OR: [{ leads: { some: await scopeFilter(tx, 'crm.lead.view') } }, { accessGrants: { some: { packageId: b.packageId, status: 'active' } } }] };
  }
  private async people(tx: Tx, batchId: string) {
    const rows = await tx.batchStudent.findMany({ where: { batchId }, orderBy: { rollNo: 'asc' } });
    const names = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    return rows.map((s) => ({ ...s, ...stay(s), name: names.get(s.customerId) ?? '' }));
  }
  private async inside(tx: Tx, batchId: string, day: string) { return (await this.people(tx, batchId)).filter((s) => inBatchOn(s, day)); }
  private async names(tx: Tx, ids: (string | null)[]) {
    return new Map((await tx.user.findMany({ where: { id: { in: ids.filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  }
  private async choices(tx: Tx, ws: string) {
    const [courses, teachers] = await Promise.all([
      tx.package.findMany({ where: { workspaceId: ws, isArchived: false, accessKind: 'course' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: ws }, { workspaceId: null }] } } }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ]);
    return { courses, teachers };
  }
  /** Checks what belongs together (dates, teacher, automatic bills) and turns days into dates. */
  private async checked(tx: Tx, input: Partial<z.infer<typeof Settings>>, b: Full | null) {
    const starts = input.startsOn ?? (b ? dayOf(b.startsOn) : null), ends = input.endsOn === undefined ? optDay(b?.endsOn ?? null) : input.endsOn;
    if (starts && ends && ends < starts) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The last day cannot be before the first day' });
    const from = input.startTime === undefined ? b?.startTime : input.startTime, to = input.endTime === undefined ? b?.endTime : input.endTime;
    if (from && to && to <= from) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The class must end after it starts' });
    if (input.teacherId && input.teacherId !== b?.teacherId && !(await this.choices(tx, this.ws())).teachers.some((u) => u.id === input.teacherId)) throw new NotFoundException({ code: 'TEACHER_NOT_FOUND', message: 'That person does not work in this business line' });
    const kind = input.feeKind ?? b?.feeKind ?? 'none', auto = (input.autoBill ?? b?.autoBill ?? false) && kind === 'monthly';
    if (kind !== 'none' && !(input.feePaise ?? b?.feePaise)) throw new BadRequestException({ code: 'NO_AMOUNT', message: 'Give the fee amount' });
    // Whoever switches automatic bills on, or changes the fee while they are on, answers for them.
    const mine = auto && (!b?.autoBill || (input.feePaise !== undefined && input.feePaise !== b.feePaise));
    if (mine && !this.can(BILL)) throw new BadRequestException({ code: 'CANNOT_BILL', message: 'Only someone who may issue invoices can do this while bills are automatic' });
    const { startsOn: _s, endsOn: _e, ...rest } = input;
    return { ...rest, ...(input.startsOn ? { startsOn: asDate(input.startsOn) } : {}), ...(input.endsOn !== undefined ? { endsOn: input.endsOn ? asDate(input.endsOn) : null } : {}), autoBill: auto, ...(mine ? { autoBillById: auth().userId, autoBillNote: null } : {}), ...(auto ? {} : { autoBillNote: null }) };
  }
  private note(tx: Tx, b: { id: string; workspaceId: string }, action: string, newValue: object) {
    return this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'batch', entityId: b.id, action, newValue });
  }
}

const CSV = { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="attendance.csv"' };
/** Routes of BatchesController (Express). */
export const BatchesRoutes = controller({ prefix: 'api/v1/batches', feature: 'module.events', create: (get) => new BatchesController(get(DbService)) }, (r, c) => {
  r.get('', { perm: TEACH }, () => c.list());
  r.post('', { perm: MANAGE }, (req) => c.create(req.body));
  r.get('parent-messages', { perm: MANAGE }, () => c.settings());
  r.put('parent-messages', { perm: MANAGE }, (req) => c.saveSettings(req.body));
  r.get(':id', { perm: TEACH }, (req) => c.get(param(req, 'id')));
  r.patch(':id', { perm: MANAGE }, (req) => c.update(param(req, 'id'), req.body));
  r.post(':id/archive', { perm: MANAGE, status: 200 }, (req) => c.archive(param(req, 'id')));
  r.get(':id/candidates', { perm: MANAGE }, (req) => c.candidates(param(req, 'id'), query(req, 'q')));
  r.post(':id/students', { perm: MANAGE, status: 200 }, (req) => c.addStudents(param(req, 'id'), req.body));
  r.patch(':id/students/:studentId', { perm: MANAGE }, (req) => c.updateStudent(param(req, 'id'), param(req, 'studentId'), req.body));
  r.put(':id/students/:studentId/parent', { perm: MANAGE }, (req) => c.saveParent(param(req, 'id'), param(req, 'studentId'), req.body));
  r.delete(':id/students/:studentId/parent', { perm: MANAGE }, (req) => c.removeParent(param(req, 'id'), param(req, 'studentId')));
  r.get(':id/attendance', { perm: TEACH }, (req) => c.attendance(param(req, 'id'), query(req, 'date')));
  r.put(':id/attendance', { perm: TEACH }, (req) => c.saveAttendance(param(req, 'id'), req.body));
  r.get(':id/register', { perm: TEACH }, (req) => c.register(param(req, 'id'), query(req, 'month')));
  r.get(':id/register.csv', { perm: TEACH, headers: CSV }, (req) => c.registerCsv(param(req, 'id'), query(req, 'month')));
  r.get(':id/fees', { perm: SEE_MONEY }, (req) => c.fees(param(req, 'id'), query(req, 'month')));
  r.post(':id/fees', { perm: BILL, status: 200 }, (req) => c.bill(param(req, 'id'), req.body));
  r.post(':id/notice', { perm: MANAGE, status: 200 }, (req) => c.notice(param(req, 'id'), req.body));
  r.get(':id/messages', { perm: MANAGE }, (req) => c.messages(param(req, 'id')));
});
