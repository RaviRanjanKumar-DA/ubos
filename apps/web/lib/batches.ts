import { WEEKDAYS, type FeeKind, type MarkCount, type ParentField, type ParentOccasion, type StudentMark } from '@ubos/shared';
import { t } from './i18n';

/** Shapes and small texts of the batch pages (8.13). */
export interface Choice { id: string; name: string }
export interface BatchRow { id: string; name: string; course: string; teacher: string | null; days: number[]; startTime: string | null; endTime: string | null; students: number; capacity: number | null; next: string | null; classToday: boolean; taken: boolean }
export interface BatchList { today: string; canManage: boolean; courses: Choice[]; teachers: Choice[]; rows: BatchRow[] }
export interface Parent { name: string; relation: string | null; mobile: string | null; email: string | null; canMessage: boolean }
export interface Student { id: string; rollNo: number; code: string; name: string; joinedOn: string; leftOn: string | null; attendance: MarkCount; customerId?: string; feePaise?: number | null; parent?: Parent | null }
export interface Batch {
  id: string; name: string; course: string; gstRate: number; teacherId: string | null; teacher: string | null; days: number[]; startsOn: string; endsOn: string | null; startTime: string | null; endTime: string | null; room: string | null; capacity: number | null;
  today: string; next: string | null; canManage: boolean; canSeeFees: boolean; canBill: boolean; teachers: Choice[]; feeKind?: FeeKind; feePaise?: number; feeDay?: number; autoBill?: boolean; autoBillNote?: string | null; students: Student[];
}
export interface DaySheet { date: string; classDay: boolean; canSave: boolean; taken: boolean; held: boolean; note: string | null; students: { id: string; rollNo: number; name: string; mark: StudentMark | null }[] }
export interface MonthSheet { month: string; days: { date: string; held: boolean; note: string | null }[]; rows: ({ id: string; rollNo: number; name: string; marks: (StudentMark | null)[] } & MarkCount)[] }
export interface FeeRow { id: string; rollNo: number; name: string; feePaise: number; state: 'unbilled' | 'free' | 'paid' | 'due' | 'overdue'; invoiceId: string | null; number: string | null; dueAt: string | null; totalPaise: number; duePaise: number }
export interface FeeSheet { month: string; kind: FeeKind; rows: FeeRow[]; billedPaise: number; duePaise: number; unbilled: number }
export interface Sent { id: string; student: string; occasion: ParentOccasion; channel: string; to: string; subject: string | null; body: string; status: string; error: string | null; at: string }
export interface How { email: boolean; templateId: string | null; fill: ParentField[] }
export interface MessageSetup { occasions: Record<ParentOccasion, How>; templates: { id: string; channel: string; name: string; language: string; body: string; blanks: number }[] }

/** 24 Dec 2026 from '2026-12-24'. */
export const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
/** 6:30 pm from '18:30'. */
export const clock = (hm: string) => { const [h, m] = hm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
export const classTimes = (b: { startTime: string | null; endTime: string | null }) => [b.startTime, b.endTime].filter(Boolean).map((x) => clock(x!)).join(' – ');
export const classDays = (days: number[]) => (days.length === 7 ? t('Every day') : days.map((d) => t(WEEKDAYS[d])).join(', '));
export const timetableText = (b: { days: number[]; startTime: string | null; endTime: string | null }) => [days(b), classTimes(b)].filter(Boolean).join(' · ');
const days = (b: { days: number[] }) => (b.days.length ? classDays(b.days) : '');
