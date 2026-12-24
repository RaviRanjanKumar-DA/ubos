/** Batches (8.13): class days, student attendance, fees and messages to parents. Days are 'YYYY-MM-DD' in IST, months 'YYYY-MM'. */
import { addDays } from './attendance';

export const STUDENT_MARKS = { present: 'Present', late: 'Late', absent: 'Absent', leave: 'On leave' } as const;
export type StudentMark = keyof typeof STUDENT_MARKS;
export const FEE_KINDS = { none: 'No fee', monthly: 'Every month', once: 'One time' } as const;
export type FeeKind = keyof typeof FEE_KINDS;
export const BATCH_LIMITS = { batches: 500, students: 500, teacherDays: 7, correctionMinutes: 10 } as const;

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const monthOf = (day: string) => day.slice(0, 7);
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
export const isMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

interface Timetable { days: number[]; startsOn: string; endsOn: string | null }
/** Whether the batch meets on this day by its timetable. */
export const isClassDay = (b: Timetable, day: string) => day >= b.startsOn && (!b.endsOn || day <= b.endsOn) && b.days.includes(utc(day).getUTCDay());
/** The next class on or after `from`, looking at most one week past the start; null when the batch is over. */
export function nextClass(b: Timetable, from: string) {
  const first = from > b.startsOn ? from : b.startsOn;
  for (let i = 0; i < 7; i++) { const d = addDays(first, i); if (isClassDay(b, d)) return d; }
  return null;
}
/** Whether the student belonged to the batch on this day. */
export const inBatchOn = (s: { joinedOn: string; leftOn: string | null }, day: string) => s.joinedOn <= day && (!s.leftOn || day < s.leftOn);

export interface MarkCount { present: number; late: number; absent: number; leave: number; percent: number | null }
/** Late counts as present. Days on leave are left out of the percentage. */
export function countMarks(marks: StudentMark[]): MarkCount {
  const c = { present: 0, late: 0, absent: 0, leave: 0 };
  for (const m of marks) c[m]++;
  const of = c.present + c.late + c.absent;
  return { ...c, percent: of ? Math.round(((c.present + c.late) * 100) / of) : null };
}

/** The key a fee is billed under: once per student for a one-time fee, else once per month. */
export const feePeriod = (kind: FeeKind, month: string) => (kind === 'once' ? 'once' : month);
/** Whether a monthly fee is due for this month: the student and the batch must both be there for some of it. */
export function feeApplies(b: { startsOn: string; endsOn: string | null }, s: { joinedOn: string; leftOn: string | null }, month: string) {
  const from = [b.startsOn, s.joinedOn].sort()[1];
  if (monthOf(from) > month || (b.endsOn && monthOf(b.endsOn) < month)) return false;
  return !s.leftOn || s.leftOn > `${month}-01`;
}
/** The fee's due date: the batch's fee day in that month, but never before today. */
export const feeDueOn = (month: string, feeDay: number, today: string) => { const d = `${month}-${String(feeDay).padStart(2, '0')}`; return d > today ? d : today; };
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
/** Fee reminders to parents: once in the three days up to the due date, and once when it is three days late. */
export function feeReminderStage(dueOn: string, today: string): 'soon' | 'late' | null {
  if (today >= addDays(dueOn, -3) && today <= dueOn) return 'soon';
  return today >= addDays(dueOn, 3) && today <= addDays(dueOn, 30) ? 'late' : null;
}

/** What can fill the blanks of an SMS or WhatsApp template sent to a parent. */
export const PARENT_FIELDS = { student: "Student's name", parent: "Parent's name", batch: 'Batch', date: 'Class date', amount: 'Amount due', due: 'Due date', message: 'Your message', organization: 'Your organization' } as const;
export type ParentField = keyof typeof PARENT_FIELDS;
export type ParentValues = Partial<Record<ParentField | 'link', string>>;
export const PARENT_OCCASIONS = { absent: 'Student was absent', fee: 'Fee is due', notice: 'A notice you write' } as const;
export type ParentOccasion = keyof typeof PARENT_OCCASIONS;
export const OCCASION_FIELDS: Record<ParentOccasion, ParentField[]> = {
  absent: ['student', 'parent', 'batch', 'date', 'organization'], fee: ['student', 'parent', 'batch', 'amount', 'due', 'organization'], notice: ['student', 'parent', 'batch', 'message', 'organization'],
};

/** The words filling a template, in order. SMS and WhatsApp refuse line breaks and empty blanks. */
export const fillParentBlanks = (fields: ParentField[], v: ParentValues) => fields.map((f) => (v[f] ?? '').replace(/\s+/g, ' ').trim() || '-');

/** The email a parent gets. */
export function parentEmail(o: ParentOccasion, v: ParentValues, subject?: string) {
  const what: Record<ParentOccasion, [string, string[]]> = {
    absent: [`${v.student} was absent on ${v.date}`, [`${v.student} was absent from ${v.batch} on ${v.date}.`, 'If you already told us, or this is a mistake, please let us know.']],
    fee: [`Fee for ${v.student}: ${v.amount} due ${v.due}`, [`${v.amount} is due for ${v.student} (${v.batch}). Please pay by ${v.due}.`, ...(v.link ? [`Pay here: ${v.link}`] : []), 'If you have already paid, thank you. Please ignore this message.']],
    notice: [subject || `About ${v.student}`, [v.message ?? '']],
  };
  const [title, lines] = what[o];
  return { subject: title.replace(/\s+/g, ' ').trim(), body: [`Hello ${v.parent},`, ...lines, `${v.organization}\nTo stop these messages, tell us and we will switch them off.`].join('\n\n') };
}
