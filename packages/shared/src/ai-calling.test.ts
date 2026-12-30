import { describe, expect, it } from 'vitest';
import { AI_CALL_LANGUAGES, AI_VOICES, aiCallEnded, aiCallInstructions, aiCallerProblem, campaignMessage, firstWords, plainText, readAiReport, spokenName } from './ai-calling';

const caller = { name: 'Priya', voice: 'priya', language: 'hinglish', extraLanguages: ['tamil'], tone: 'calm', greeting: null, knowledge: 'Fees are Rs 5000 {secret}', handover: [{ name: 'Arjun' }, { name: 'Neha' }], isActive: true };

describe('AI calling', () => {
  it('first words name the AI in every language, for women and men', () => {
    for (const language of Object.keys(AI_CALL_LANGUAGES)) for (const voice of ['priya', 'amit']) for (const d of ['in', 'out'] as const) {
      const t = firstWords({ ...caller, language, voice }, 'Vastu House', d, 'Ravi');
      expect(t).toMatch(/AI|एआई|एआय|এআই|ஏஐ|ఏఐ|એઆઈ|ಎಐ|എഐ|ਏਆਈ|ଏଆଇ/);
      expect(t).not.toMatch(/[{}]/);
      expect(t).toContain('Vastu House');
    }
    expect(firstWords({ ...caller, voice: 'amit' }, 'X', 'in')).toContain('सकता');
    expect(firstWords({ ...caller, voice: 'amit' }, 'X', 'out')).toContain('बोल रहा');
    expect(firstWords({ ...caller, greeting: 'Welcome to {x} us' }, 'X', 'in')).toBe('Welcome to x us (Priya, AI assistant)');
  });
  it('instructions hold the facts, the people and the fixed rules; outside text cannot add fields', () => {
    const t = aiCallInstructions(caller, 'Vastu House', 'in');
    expect(t).toContain('Arjun: use transfer_call_1');
    expect(t).toContain('Neha: use transfer_call_2');
    expect(t).toContain('OTP');
    expect(t).not.toContain('{secret}');
    expect(t).not.toContain('{message}');
    expect(aiCallInstructions(caller, 'V', 'out')).toContain('{message}');
    expect(aiCallInstructions({ ...caller, handover: [] }, 'V', 'in')).toContain('cannot transfer');
    expect(aiCallInstructions({ ...caller, isActive: false }, 'V', 'in')).not.toContain('5000');
  });
  it('checks the settings', () => {
    const ok = { ...caller, answersCalls: false, phoneNumberId: null, helpFrom: 10, helpTo: 19 };
    expect(aiCallerProblem(ok)).toBeNull();
    expect(aiCallerProblem({ ...ok, answersCalls: true })).toMatch(/number/);
    expect(aiCallerProblem({ ...ok, answersCalls: true, phoneNumberId: 'x', knowledge: 'short' })).toMatch(/Write/);
    expect(aiCallerProblem({ ...ok, voice: 'nobody' })).toMatch(/voice/);
    expect(aiCallerProblem({ ...ok, helpTo: 10 })).toMatch(/hours/);
    expect(Object.keys(AI_VOICES)).toHaveLength(16);
  });
  it('says only short names, and cleans messages', () => {
    expect(spokenName('Ravi Kumar')).toBe('Ravi');
    expect(spokenName('रवि कुमार')).toBe('रवि');
    expect(spokenName('Caller +919999999999')).toBe('');
    expect(spokenName('{message}')).toBe('');
    expect(plainText('a {b}\n c')).toBe('a b\n c');
    expect(campaignMessage('Hi {name}, class at 5 {x}', 'Asha')).toBe('Hi Asha, class at 5 x');
  });
  it('reads the report in the shapes providers send', () => {
    expect(readAiReport({ summary: 'Asked fees', solved: 'yes', wants_person: 'no', do_not_call: 'no' }, null, null)).toMatchObject({ summary: 'Asked fees', solved: true, wantsPerson: false, doNotCall: false });
    expect(readAiReport({ General: { 'Call Summary': { subjective: 'Wants a visit' }, Solved: { objective: 'No' }, best_time: { subjective: 'none' } } }, null, null)).toMatchObject({ summary: 'Wants a visit', solved: false, wantsPerson: true, bestTime: null });
    expect(readAiReport('{"do_not_call":true}', 'S', null)).toMatchObject({ doNotCall: true, summary: 'S' });
    expect(readAiReport(null, null, null)).toMatchObject({ summary: null, solved: null, wantsPerson: false });
  });
  it('hears "do not call" from the customer, not from the AI', () => {
    expect(readAiReport(null, null, 'assistant: hello\nuser: please do not call me again').doNotCall).toBe(true);
    expect(readAiReport(null, null, 'user: mujhe call mat karo').doNotCall).toBe(true);
    expect(readAiReport(null, null, 'user: मुझे कॉल मत कीजिए').doNotCall).toBe(true);
    expect(readAiReport(null, null, "assistant: we do not call at night\nuser: ok, call me tomorrow").doNotCall).toBe(false);
  });
  it('knows when a call is over', () => {
    expect(aiCallEnded('in-progress', 10, false)).toBeNull();
    expect(aiCallEnded('call-disconnected', 10, false)).toBeNull();
    expect(aiCallEnded('completed', 40, false)).toBe('completed');
    expect(aiCallEnded('completed', 0, false)).toBe('no_answer');
    expect(aiCallEnded('completed', 9, true)).toBe('voicemail');
    expect(aiCallEnded('no-answer', 0, false)).toBe('no_answer');
  });
});
