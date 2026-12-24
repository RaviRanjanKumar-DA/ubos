/** Surveys and ratings (8.3): question types, checking a customer's answers, and the figures on the results page. */

export const QUESTION_TYPES = { rating: 'Rating (1 to 5 stars)', choice: 'Choose one', yesno: 'Yes or no', text: 'Written answer' } as const;
export type QuestionType = keyof typeof QUESTION_TYPES;
export interface SurveyQuestion { id: string; type: QuestionType; label: string; required: boolean; options?: string[] }
export type AnswerValue = string | number | boolean;
/** An answer keeps the question's words, so it still reads right after the survey is changed. */
export interface SurveyAnswer { id: string; type: QuestionType; label: string; value: AnswerValue }

export const MAX_QUESTIONS = 10;
/** A link sent to one customer works for this long. */
export const SURVEY_LINK_DAYS = 30;
/** After an automatic request, the same customer is not asked the same survey again for this long. */
export const SURVEY_REST_DAYS = 7;

/** Checks the answers to the extra questions. Unknown questions are ignored; empty ones are left out. */
export function checkAnswers(questions: SurveyQuestion[], given: Record<string, unknown>): { ok: true; answers: SurveyAnswer[] } | { ok: false; id: string; message: string } {
  const answers: SurveyAnswer[] = [];
  for (const q of questions) {
    const raw = given[q.id];
    const v = typeof raw === 'string' ? raw.trim() : raw;
    if (v === undefined || v === null || v === '') {
      if (q.required) return { ok: false, id: q.id, message: `Please answer: ${q.label}` };
      continue;
    }
    const good = q.type === 'rating' ? Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5
      : q.type === 'yesno' ? typeof v === 'boolean'
      : q.type === 'choice' ? typeof v === 'string' && (q.options ?? []).includes(v)
      : typeof v === 'string' && v.length <= 1000;
    if (!good) return { ok: false, id: q.id, message: `This answer does not fit: ${q.label}` };
    answers.push({ id: q.id, type: q.type, label: q.label, value: v as AnswerValue });
  }
  return { ok: true, answers };
}

const average = (n: number[]) => (n.length ? Math.round((n.reduce((s, x) => s + x, 0) / n.length) * 10) / 10 : null);
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);

/** Average, spread of stars, share of happy customers (4 or 5 stars) and how many of those asked have answered. */
export function ratingStats(ratings: number[], asked: number, answeredOfAsked: number) {
  return {
    answers: ratings.length, average: average(ratings), happyPct: percent(ratings.filter((r) => r >= 4).length, ratings.length),
    stars: [1, 2, 3, 4, 5].map((star) => ratings.filter((r) => r === star).length),
    asked, answeredOfAsked, responsePct: percent(answeredOfAsked, asked),
  };
}

/** One question's result: the average for stars, a count per option for the others. Written answers are only counted. */
export function questionStats(q: SurveyQuestion, all: SurveyAnswer[][]) {
  const values = all.flatMap((a) => a.filter((x) => x.id === q.id && x.type === q.type).map((x) => x.value));
  const counts = q.type === 'yesno' ? [{ label: 'Yes', count: values.filter((v) => v === true).length }, { label: 'No', count: values.filter((v) => v === false).length }]
    : q.type === 'choice' ? (q.options ?? []).map((label) => ({ label, count: values.filter((v) => v === label).length }))
    : [];
  return { id: q.id, label: q.label, type: q.type, answers: values.length, average: q.type === 'rating' ? average(values as number[]) : null, counts };
}

export const starsText = (n: number) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
export const answerText = (v: AnswerValue) => (v === true ? 'Yes' : v === false ? 'No' : String(v));
