// Tests, quizzes and assignments (8.12): the question types, checking by itself, and reading pasted questions. Pure, so it is
// tested on its own; only the server ever holds the right answers while a student is working.

export const ASSESSMENT_LIMITS = { questions: 200, options: 10, answerMax: 20_000, fileBytes: 20 * 1024 * 1024, filesPerQuestion: 5, paste: 60_000 } as const;
export const ASSESSMENT_KINDS = { test: 'Test or quiz', assignment: 'Assignment' } as const;
export const TEST_QUESTION_TYPES = { single: 'One right answer', multi: 'Several right answers', number: 'A number', short: 'Short answer', long: 'Long answer', file: 'Upload a file' } as const;
export type TestQuestionType = keyof typeof TEST_QUESTION_TYPES;
export const SHOW_ANSWERS = { never: 'Only the marks', after: 'Marks and right answers', closed: 'Right answers after the closing time' } as const;
/** Marks taken away for a wrong choice, as a share of the marks of the question. */
export const NEGATIVE_MARKS = { 0: 'None', 25: 'One fourth', 33: 'One third', 50: 'Half', 100: 'Full marks' } as const;

export interface Question {
  id: string; type: TestQuestionType; text: string; marks: number; explain?: string;
  options?: { id: string; text: string }[]; correct?: string[]; // single, multi
  value?: number; tolerance?: number; // number
  accept?: string[]; // short
}
/** What the student gives: option ids, text (also for a number), or nothing yet. Files are kept apart. */
export type Answer = { choice?: string[]; text?: string };
export interface Mark { marks: number | null; right: boolean | null; note?: string }

export const byPerson = (q: Question) => q.type === 'long' || q.type === 'file';
const round = (n: number) => Math.round(n * 100) / 100;
/** Small differences in writing do not count: capitals, spaces, a full stop at the end. */
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.।]+$/, '').trim();
const DIGITS: Record<string, string> = Object.fromEntries([...'०१२३४५६७८९'].map((d, i) => [d, String(i)]));
/** 1,250.50 or १२५० as a number; null when it is not one. */
export function answerNumber(s: string): number | null {
  const v = s.replace(/[०-९]/g, (d) => DIGITS[d]).replace(/[,\s]/g, '');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(v) ? Number(v) : null;
}
export const isBlank = (a: Answer | undefined) => !a || (!a.choice?.length && !a.text?.trim());

/** Checks one answer. `negativePct` applies to a wrong choice only, never to an empty one or to written answers. */
export function checkAnswer(q: Question, a: Answer | undefined, negativePct = 0): Mark {
  if (byPerson(q)) return { marks: null, right: null };
  if (isBlank(a)) return { marks: 0, right: false };
  const is = (right: boolean, lose = 0): Mark => ({ marks: right ? q.marks : lose ? -round(lose === 33 ? q.marks / 3 : (q.marks * lose) / 100) : 0, right });
  if (q.type === 'single' || q.type === 'multi') {
    const want = new Set(q.correct ?? []), got = new Set(a!.choice ?? []);
    return is(want.size > 0 && want.size === got.size && [...want].every((x) => got.has(x)), negativePct);
  }
  if (q.type === 'number') { const n = answerNumber(a!.text ?? ''); return is(n !== null && Math.abs(n - (q.value ?? NaN)) <= (q.tolerance ?? 0) + 1e-9); }
  return is((q.accept ?? []).some((x) => plain(x) === plain(a!.text ?? '')));
}

export interface Result { score: number; max: number; percent: number; waiting: number; passed: boolean | null }
/** The total. While a person still has answers to check, `passed` stays open. The total never goes below zero. */
export function totalOf(questions: Question[], marks: Record<string, Mark>, passPct: number): Result {
  const max = round(questions.reduce((n, q) => n + q.marks, 0));
  const score = Math.max(0, round(questions.reduce((n, q) => n + (marks[q.id]?.marks ?? 0), 0)));
  const waiting = questions.filter((q) => (marks[q.id]?.marks ?? null) === null).length;
  const percent = max ? round((score / max) * 100) : 0;
  return { score, max, percent, waiting, passed: waiting ? null : percent >= passPct };
}
/** Every answer checked at once; answers given to a person start empty, blank ones at zero. */
export function checkAll(questions: Question[], answers: Record<string, Answer>, negativePct: number, hasFile: (id: string) => boolean): Record<string, Mark> {
  return Object.fromEntries(questions.map((q) => [q.id, byPerson(q) && isBlank(answers[q.id]) && !hasFile(q.id) ? { marks: 0, right: false } : checkAnswer(q, answers[q.id], negativePct)]));
}

/** The question as a student may see it: no right answers, no explanation. */
export const forStudent = ({ id, type, text, marks, options }: Question) => ({ id, type, text, marks, ...(options ? { options: options.map((o) => ({ id: o.id, text: o.text })) } : {}) });

/** What is missing from a question, or null when it can be used. */
export function questionProblem(q: Omit<Question, 'id'>): string | null {
  if (q.type === 'single' || q.type === 'multi') {
    const ids = (q.options ?? []).map((o) => o.id);
    if (ids.length < 2) return 'Give at least two choices';
    if (new Set(ids).size !== ids.length || new Set(q.options!.map((o) => plain(o.text))).size !== ids.length) return 'Two choices are the same';
    const right = new Set(q.correct ?? []);
    if (!right.size || ![...right].every((x) => ids.includes(x))) return 'Mark the right answer';
    if (q.type === 'single' && right.size > 1) return 'Only one answer can be right here';
  }
  if (q.type === 'number' && !Number.isFinite(q.value)) return 'Give the right number';
  if (q.type === 'short' && !(q.accept ?? []).some((x) => plain(x))) return 'Give at least one right answer';
  return null;
}

/** The last moment to hand in: the time limit or the closing time, whichever comes first. */
export function dueOf(start: Date, minutes: number | null, closesAt: Date | null): Date | null {
  const ends = [minutes ? start.getTime() + minutes * 60_000 : null, closesAt?.getTime() ?? null].filter((x): x is number => x !== null);
  return ends.length ? new Date(Math.min(...ends)) : null;
}

/**
 * Reads questions pasted from Word or a chat:
 *   1. Capital of India?      a) Mumbai  (each choice on its own line)      Answer: b      Marks: 2      Why: …
 * A question starts with a number, or after an empty line. Several letters make a "several right answers" question, an answer without
 * choices a short answer (or a number). Questions that cannot be read come back with the reason.
 */
export function readQuestions(input: string): { questions: Omit<Question, 'id'>[]; problems: { line: number; text: string; why: string }[] } {
  type Draft = { line: number; text: string[]; options: string[]; answer: string; marks: number; explain: string };
  const drafts: Draft[] = [];
  let d: Draft | null = null, gap = true;
  input.slice(0, ASSESSMENT_LIMITS.paste).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) { gap = true; return; }
    const option = line.match(/^\(?([a-jA-J])[).]\s*(.+)$/);
    const answer = line.match(/^(?:answer|ans|उत्तर)\s*[:.\-]\s*(.+)$/i);
    const marks = line.match(/^(?:marks?|अंक)\s*[:.\-]\s*(\d{1,3})$/i);
    const why = line.match(/^(?:why|explanation|solution|हल)\s*[:.\-]\s*(.+)$/i);
    const start = line.match(/^(?:q(?:uestion)?\s*\.?\s*)?\d{1,3}\s*[).:]\s*(.+)$/i);
    if (d && option && !start) d.options.push(option[2].trim());
    else if (d && answer) d.answer = answer[1].trim();
    else if (d && marks) d.marks = Number(marks[1]);
    else if (d && why) d.explain = why[1].trim();
    else if (start || !d || (gap && (d.answer || d.options.length))) drafts.push(d = { line: i + 1, text: [start ? start[1] : line], options: [], answer: '', marks: 1, explain: '' });
    else if (!d.options.length && !d.answer) d.text.push(line);
    else if (d.options.length && !d.answer) d.options[d.options.length - 1] += ` ${line}`;
    gap = false;
  });
  const questions: Omit<Question, 'id'>[] = [], problems: { line: number; text: string; why: string }[] = [];
  for (const x of drafts) {
    const base = { text: x.text.join('\n').slice(0, 4000), marks: Math.min(100, Math.max(1, x.marks)), ...(x.explain ? { explain: x.explain.slice(0, 2000) } : {}) };
    let q: Omit<Question, 'id'>;
    if (x.options.length) {
      const options = x.options.map((text, i) => ({ id: String.fromCharCode(97 + i), text: text.slice(0, 1000) }));
      const letters = x.answer.toLowerCase().replace(/\band\b/g, ',').split(/[\s,&/]+/).map((s) => s.replace(/[().]/g, '')).filter(Boolean);
      const same = options.filter((o) => plain(o.text) === plain(x.answer)).map((o) => o.id);
      const correct = letters.every((l) => /^[a-j]$/.test(l)) ? [...new Set(letters)] : same;
      q = { ...base, type: correct.length > 1 ? 'multi' : 'single', options, correct };
    } else if (!x.answer) q = { ...base, type: 'long' };
    else { const n = answerNumber(x.answer); q = n === null ? { ...base, type: 'short', accept: x.answer.split('|').map((s) => s.trim()).filter(Boolean).slice(0, 20) } : { ...base, type: 'number', value: n, tolerance: 0 }; }
    const why = questionProblem(q);
    if (why) problems.push({ line: x.line, text: base.text.slice(0, 80), why }); else questions.push(q);
  }
  return { questions, problems };
}

/** What Claude returns when a teacher asks for marks on written answers. The teacher decides. */
export const ANSWER_MARKS_SCHEMA = {
  type: 'object',
  properties: { answers: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' }, marks: { type: 'number' }, reason: { type: 'string', description: 'One or two short sentences for the student.' } }, required: ['n', 'marks', 'reason'], additionalProperties: false } } },
  required: ['answers'], additionalProperties: false,
} as const;
