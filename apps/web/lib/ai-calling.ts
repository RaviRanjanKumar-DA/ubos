/** Web helpers for AI calling (8.38). Rules live in @ubos/shared/ai-calling. */
import { AI_CALL_LANGUAGES, AI_CALL_LIMITS, AI_CALL_STATUS, AI_CALL_TONES, AI_VOICES, type AiCallStatus } from '@ubos/shared';

export { AI_CALL_LIMITS, AI_CALL_LANGUAGES };
export interface AiCallerForm {
  name: string; voice: string; language: string; extraLanguages: string[]; tone: string; greeting: string; knowledge: string; handoverIds: string[]; helpFrom: number; helpTo: number;
  answersCalls: boolean; phoneNumberId: string; maxMinutes: number; parallel: number; callsPerDay: number; isActive: boolean;
}
export interface AiCallerRow extends Omit<AiCallerForm, 'greeting' | 'phoneNumberId'> {
  id: string; greeting: string | null; phoneNumberId: string | null; phoneNumber: string | null; ready: boolean; problem: string | null; hello: string; last30: { in: number; out: number; minutes: number };
}
export interface AiCallingData { account: { connected: boolean; keyHint: string | null; canConnect: boolean }; people: { value: string; label: string; hasMobile: boolean }[]; myMobile: boolean; callers: AiCallerRow[] }
export interface AiNumber { id: string; phone: string; company: string }
export interface AiCallRow {
  id: string; at: string; direction: 'inbound' | 'outbound'; status: AiCallStatus; caller: string | null; leadId: string | null; customer: string | null; phone: string | null; durationSec: number;
  summary: string | null; solved: boolean | null; optOut: boolean; handedTo: string | null; handedOk: boolean | null; error: string | null; campaign: boolean; transcript: string | null;
}

export const NEW_AI_CALLER: AiCallerForm = { name: 'Priya', voice: 'priya', language: 'hinglish', extraLanguages: [], tone: 'friendly', greeting: '', knowledge: '', handoverIds: [], helpFrom: 10, helpTo: 19, answersCalls: false, phoneNumberId: '', maxMinutes: AI_CALL_LIMITS.maxMinutes.default, parallel: AI_CALL_LIMITS.parallel.default, callsPerDay: AI_CALL_LIMITS.callsPerDay.default, isActive: true };
export const formOf = (c: AiCallerRow): AiCallerForm => ({ name: c.name, voice: c.voice, language: c.language, extraLanguages: c.extraLanguages, tone: c.tone, greeting: c.greeting ?? '', knowledge: c.knowledge, handoverIds: c.handoverIds, helpFrom: c.helpFrom, helpTo: c.helpTo, answersCalls: c.answersCalls, phoneNumberId: c.phoneNumberId ?? '', maxMinutes: c.maxMinutes, parallel: c.parallel, callsPerDay: c.callsPerDay, isActive: c.isActive });
export const bodyOf = (f: AiCallerForm) => ({ ...f, greeting: f.greeting.trim() || null, phoneNumberId: f.phoneNumberId || null });

export const voiceOptions = (gender: 'female' | 'male') => Object.entries(AI_VOICES).filter(([, v]) => v.gender === gender).map(([value, v]) => ({ value, label: v.label, fits: v.fits }));
export const languageOptions = Object.entries(AI_CALL_LANGUAGES).map(([k, v]) => [k, v.label] as [string, string]);
export const toneOptions = Object.entries(AI_CALL_TONES).map(([k, v]) => [k, v.label] as [string, string]);
export const toneText = (t: string) => AI_CALL_TONES[t as keyof typeof AI_CALL_TONES]?.how ?? '';
export const label = { voice: (v: string) => AI_VOICES[v as keyof typeof AI_VOICES]?.label ?? v, language: (l: string) => AI_CALL_LANGUAGES[l as keyof typeof AI_CALL_LANGUAGES]?.label ?? l, tone: (t: string) => AI_CALL_TONES[t as keyof typeof AI_CALL_TONES]?.label ?? t, status: (s: AiCallStatus) => AI_CALL_STATUS[s] };
export const lengthText = (sec: number) => (sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '—');
/** How a call went, in words and a colour. */
export function resultOf(c: AiCallRow): { tone: 'ok' | 'warn' | 'bad' | 'grey'; text: string } {
  if (c.status !== 'completed') return { tone: c.status === 'failed' ? 'bad' : 'grey', text: label.status(c.status) };
  if (c.handedTo) return c.handedOk ? { tone: 'ok', text: `Connected to ${c.handedTo}` } : { tone: 'warn', text: `${c.handedTo} did not pick up` };
  return c.solved === false ? { tone: 'warn', text: 'Needs a person' } : { tone: 'ok', text: c.solved ? 'Solved by AI' : 'Talked' };
}
