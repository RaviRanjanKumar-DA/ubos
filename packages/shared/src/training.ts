/** Staff training (8.30): the course builder's courses, given to the people who work here. */
export const TRAINING = { people: 2_000, rules: 20, maxDays: 365, warnDays: 3 } as const;
export const TRAINING_FOR = { everyone: 'Everyone in the company', team: 'A team', role: 'A role' } as const;
export type TrainingFor = keyof typeof TRAINING_FOR;

/**
 * Somebody who learns as a member of staff. Lessons, videos and tests keep this key where a customer's id would stand,
 * so both study by the same rules. It never looks like an id, and it is not the "staff:" of a video preview, which may see everything.
 */
const KEY = 'trainee:';
export const traineeKey = (userId: string) => KEY + userId;
export const traineeOf = (key: string): string | null => (key.startsWith(KEY) ? key.slice(KEY.length) : null);

export type TrainingState = 'done' | 'late' | 'started' | 'new';
/** `today` and `dueOn` are days in India, YYYY-MM-DD. The last day itself still counts. */
export function trainingState(p: { finished: boolean; dueOn: string | null; started: boolean }, today: string): TrainingState {
  if (p.finished) return 'done';
  if (p.dueOn && p.dueOn < today) return 'late';
  return p.started ? 'started' : 'new';
}
/** Everything counts: each lesson, and each test or assignment as one step, done when it was passed once. */
export function trainingDone(lessons: { done: number; of: number }, tests: { passed: number; of: number }) {
  const done = lessons.done + tests.passed, of = lessons.of + tests.of;
  return { done, of, percent: of ? Math.floor((done / of) * 100) : 0, finished: of > 0 && done === of };
}
/** Which reminder is due now: 1 = the last days begin, 2 = the time is over. `told` is the last one sent, so none comes twice. */
export function trainingReminder(dueOn: string | null, told: number, today: string): 0 | 1 | 2 {
  if (!dueOn) return 0;
  if (dueOn < today) return told < 2 ? 2 : 0;
  const days = Math.round((Date.parse(dueOn) - Date.parse(today)) / 86_400_000);
  return told < 1 && days <= TRAINING.warnDays ? 1 : 0;
}
