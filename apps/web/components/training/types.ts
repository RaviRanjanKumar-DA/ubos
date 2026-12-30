import type { TrainingState } from '@ubos/shared';
import { t } from '@/lib/i18n';

export const TRAINING_API = '/api/v1/training';
export interface TrainingRow { id: string; name: string; forStaff: boolean; isPublished: boolean; lessons: number; people: number; finished: number; late: number }
export interface Learner { id: string; userId: string; name: string; dueOn: string | null; finishedAt: string | null; percent: number; done: number; of: number; tests: { passed: number; of: number; best: number | null }; lastAt: string | null; state: TrainingState }
export interface Group { kind: 'everyone' | 'team' | 'role'; refId: string | null; days: number | null }
interface Named { id: string; name: string }
export interface TrainingData { id: string; name: string; forStaff: boolean; isPublished: boolean; lessons: number; rules: Group[]; users: Named[]; teams: Named[]; roles: Named[]; people: Learner[] }
/** Runs one change, shows what came of it and reads the course again. */
export type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;

export const stateLabel = (s: TrainingState) => ({ done: t('Finished'), late: t('Late'), started: t('Started'), new: t('Not started') })[s];
export const STATE_TONE = { done: 'ok', late: 'bad', started: 'warn', new: 'grey' } as const;
