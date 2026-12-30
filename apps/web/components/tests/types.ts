import type { Answer, Mark, Question } from '@ubos/shared';

export interface TestData { id: string; title: string; kind: string; instructions: string; minutes: number | null; attempts: number; passPct: number; negativePct: number; shuffle: boolean; showAnswers: string; opensAt: string | null; closesAt: string | null; isPublished: boolean; course: string; questions: Question[]; begun: number }
export interface PaperRow { id: string; number: number; status: 'open' | 'submitted' | 'checked'; startedAt: string; submittedAt: string | null; score: number | null; maxScore: number | null; percent: number | null; passed: boolean | null; customer: { id: string; code: string; name: string } | null; /** Name of a member of staff who took it in training. */ staff: string | null }
export interface PaperData extends PaperRow { remark: string | null; questions: Question[]; answers: Record<string, Answer>; marks: Record<string, Mark>; files: { id: string; questionId: string; name: string; bytes: number }[] }
/** Runs one change and shows the result; true when it worked. */
export type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
