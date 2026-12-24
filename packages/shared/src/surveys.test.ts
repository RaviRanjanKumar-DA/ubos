import { describe, expect, it } from 'vitest';
import { checkAnswers, questionStats, ratingStats, starsText, type SurveyQuestion } from './surveys';

const Q: SurveyQuestion[] = [
  { id: 'a', type: 'rating', label: 'Staff', required: true },
  { id: 'b', type: 'choice', label: 'Heard from', required: false, options: ['Friend', 'Google'] },
  { id: 'c', type: 'yesno', label: 'Come again?', required: false },
  { id: 'd', type: 'text', label: 'Anything else', required: false },
];

describe('survey answers', () => {
  it('keeps good answers with the words of the question and leaves out empty ones', () => {
    expect(checkAnswers(Q, { a: 4, b: 'Google', c: false, d: '  ', zzz: 1 })).toEqual({ ok: true, answers: [
      { id: 'a', type: 'rating', label: 'Staff', value: 4 }, { id: 'b', type: 'choice', label: 'Heard from', value: 'Google' }, { id: 'c', type: 'yesno', label: 'Come again?', value: false },
    ] });
  });
  it('refuses a missing required answer and answers that do not fit', () => {
    expect(checkAnswers(Q, {})).toMatchObject({ ok: false, id: 'a' });
    for (const bad of [{ a: 6 }, { a: 2.5 }, { a: '4' }, { a: 4, b: 'Radio' }, { a: 4, c: 'yes' }, { a: 4, d: 'x'.repeat(1001) }, { a: 4, d: { x: 1 } }]) expect(checkAnswers(Q, bad).ok).toBe(false);
  });
});

describe('survey figures', () => {
  it('works out the average, happy share and response rate', () => {
    expect(ratingStats([5, 4, 2], 4, 2)).toEqual({ answers: 3, average: 3.7, happyPct: 67, stars: [0, 1, 0, 1, 1], asked: 4, answeredOfAsked: 2, responsePct: 50 });
    expect(ratingStats([], 0, 0)).toMatchObject({ average: null, happyPct: null, responsePct: null });
  });
  it('counts each question', () => {
    const all = [[{ id: 'b', type: 'choice' as const, label: 'x', value: 'Google' }, { id: 'c', type: 'yesno' as const, label: 'x', value: true }], [{ id: 'a', type: 'rating' as const, label: 'x', value: 4 }]];
    expect(questionStats(Q[1], all).counts).toEqual([{ label: 'Friend', count: 0 }, { label: 'Google', count: 1 }]);
    expect(questionStats(Q[2], all).counts[0]).toEqual({ label: 'Yes', count: 1 });
    expect(questionStats(Q[0], all).average).toBe(4);
    expect(starsText(2)).toBe('★★☆☆☆');
  });
});
