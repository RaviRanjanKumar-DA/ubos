import { describe, expect, it } from 'vitest';
import { answerNumber, checkAll, checkAnswer, dueOf, forStudent, questionProblem, readQuestions, totalOf, type Question } from './assessments';

const opts = [{ id: 'a', text: 'Mumbai' }, { id: 'b', text: 'Delhi' }, { id: 'c', text: 'Pune' }];
const one: Question = { id: '1', type: 'single', text: 'Capital?', marks: 4, options: opts, correct: ['b'], explain: 'Since 1911' };
const many: Question = { id: '2', type: 'multi', text: 'In Maharashtra?', marks: 2, options: opts, correct: ['a', 'c'] };
const num: Question = { id: '3', type: 'number', text: 'Pi?', marks: 1, value: 3.14, tolerance: 0.01 };
const short: Question = { id: '4', type: 'short', text: 'River?', marks: 1, accept: ['Ganga', 'गंगा'] };
const long: Question = { id: '5', type: 'long', text: 'Explain', marks: 10 };

describe('assessments', () => {
  it('checks choices, with marks taken away only for a wrong one', () => {
    expect(checkAnswer(one, { choice: ['b'] }, 25)).toEqual({ marks: 4, right: true });
    expect(checkAnswer(one, { choice: ['a'] }, 25)).toEqual({ marks: -1, right: false });
    expect(checkAnswer(one, { choice: [] }, 25)).toEqual({ marks: 0, right: false });
    expect(checkAnswer(one, undefined, 25).marks).toBe(0);
    expect(checkAnswer(many, { choice: ['c', 'a'] }).marks).toBe(2);
    expect(checkAnswer(many, { choice: ['a'] }).marks).toBe(0);
    expect(checkAnswer(many, { choice: ['a', 'b', 'c'] }).marks).toBe(0);
  });
  it('checks numbers and short answers fairly', () => {
    expect(checkAnswer(num, { text: '3.15' }).right).toBe(true);
    expect(checkAnswer(num, { text: '3.2' }, 100)).toEqual({ marks: 0, right: false });
    expect(answerNumber('१,२५०.५')).toBe(1250.5);
    expect(answerNumber('12abc')).toBeNull();
    expect(answerNumber('')).toBeNull();
    expect(checkAnswer(short, { text: '  GANGA. ' }).right).toBe(true);
    expect(checkAnswer(short, { text: 'गंगा' }).right).toBe(true);
    expect(checkAnswer(short, { text: 'Yamuna' }).right).toBe(false);
  });
  it('leaves long answers to a person and decides pass only when all are checked', () => {
    const qs = [one, long], m = checkAll(qs, { 1: { choice: ['b'] }, 5: { text: 'Because' } }, 0, () => false);
    expect(totalOf(qs, m, 50)).toEqual({ score: 4, max: 14, percent: 28.57, waiting: 1, passed: null });
    expect(totalOf(qs, { ...m, 5: { marks: 6, right: null } }, 50)).toMatchObject({ score: 10, waiting: 0, passed: true });
    expect(checkAll([long], {}, 0, () => false)[5].marks).toBe(0);
    expect(checkAll([long], {}, 0, () => true)[5].marks).toBeNull();
  });
  it('never goes below zero in total', () => expect(totalOf([one], { 1: { marks: -4, right: false } }, 0)).toMatchObject({ score: 0, passed: true }));
  it('gives the student no right answers', () => expect(JSON.stringify([one, num, short].map(forStudent))).not.toMatch(/correct|value|accept|1911|Ganga/));
  it('finds unusable questions', () => {
    expect(questionProblem({ ...one, correct: ['z'] })).toBe('Mark the right answer');
    expect(questionProblem({ ...one, correct: ['a', 'b'] })).toBe('Only one answer can be right here');
    expect(questionProblem({ ...one, options: [opts[0], { id: 'x', text: 'mumbai ' }] })).toBe('Two choices are the same');
    expect(questionProblem(one)).toBeNull();
  });
  it('ends at the time limit or the closing time', () => {
    const s = new Date('2026-12-24T10:00:00Z');
    expect(dueOf(s, 30, null)?.toISOString()).toBe('2026-12-24T10:30:00.000Z');
    expect(dueOf(s, 30, new Date('2026-12-24T10:10:00Z'))?.toISOString()).toBe('2026-12-24T10:10:00.000Z');
    expect(dueOf(s, null, null)).toBeNull();
  });
  it('reads pasted questions', () => {
    const r = readQuestions('1. Capital of India?\na) Mumbai\nb) Delhi\nAnswer: b\nMarks: 2\nWhy: Since 1911\n\nQ2) In Maharashtra?\n(A) Mumbai\n(B) Delhi\n(C) Pune\nAns: A, C\n\n3. 6 x 7\nAnswer: 42\n\n4. National river\nAnswer: Ganga | गंगा\n\n5. Explain the grid\nin your own words\n\n6. Broken?\na) Yes\nb) No');
    expect(r.questions.map((q) => q.type)).toEqual(['single', 'multi', 'number', 'short', 'long']);
    expect(r.questions[0]).toMatchObject({ text: 'Capital of India?', marks: 2, correct: ['b'], explain: 'Since 1911' });
    expect(r.questions[1].correct).toEqual(['a', 'c']);
    expect(r.questions[4].text).toBe('Explain the grid\nin your own words');
    expect(r.problems).toEqual([{ line: 23, text: 'Broken?', why: 'Mark the right answer' }]);
  });
});
