import { describe, expect, it } from 'vitest';
import { agentProblems, cleanAnswers, decideTool, inCallingHours, agentDayStart, nextCallingTime, normalizeAgent, runOpening, type AgentConfig } from './agents';

const base: AgentConfig = {
  name: ' Qualifier ', goal: ' Qualify the lead ', tools: ['get_lead', 'add_lead_note', 'draft_message', 'get_lead'], askFirst: ['get_lead'], trigger: 'manual',
  staleDays: 3, onlyStageIds: [], maxSteps: 40, runsPerDay: 0, voice: null, callsPerDay: 5, callFrom: 10, callTo: 19,
};

describe('agents', () => {
  it('normalizes settings: unique tools, ranges, draft always asks, read tools never ask', () => {
    const n = normalizeAgent(base);
    expect(n.tools).toEqual(['get_lead', 'add_lead_note', 'draft_message']);
    expect(n.askFirst).toEqual(['draft_message']);
    expect(n.maxSteps).toBe(15);
    expect(n.runsPerDay).toBe(1);
    expect(n.staleDays).toBeNull();
    expect(n.name).toBe('Qualifier');
  });
  it('finds setting problems', () => {
    expect(agentProblems(normalizeAgent(base))).toEqual([]);
    expect(agentProblems({ ...base, tools: ['add_lead_note'], askFirst: [] })).toContain('The agent needs “Read the lead” to know what it is working on.');
    const v = agentProblems({ ...base, tools: ['get_lead', 'call_lead'], askFirst: [], voice: null, callFrom: 8, callTo: 22 });
    expect(v.some((x) => x.includes('call script'))).toBe(true);
    expect(v.some((x) => x.includes('9 AM to 9 PM'))).toBe(true);
    expect(agentProblems({ ...base, trigger: 'stale_lead', staleDays: null }).length).toBe(1);
  });
  it('decides each tool call: other leads and other tools blocked, closing asks', () => {
    const c = normalizeAgent(base);
    expect(decideTool(c, 'L1', 'get_lead', { leadId: 'L1' })).toEqual({ kind: 'run' });
    expect(decideTool(c, 'L1', 'get_lead', { leadId: 'L2' }).kind).toBe('block');
    expect(decideTool(c, 'L1', 'move_lead_stage', { leadId: 'L1' }).kind).toBe('block');
    expect(decideTool(c, 'L1', 'delete_everything', {}).kind).toBe('block');
    expect(decideTool(c, 'L1', 'draft_message', { leadId: 'L1' }).kind).toBe('ask');
    expect(decideTool({ tools: ['move_lead_stage'], askFirst: [] }, 'L1', 'move_lead_stage', { leadId: 'L1' }, true).kind).toBe('ask');
  });
  it('works out calling hours in India time', () => {
    const at = (iso: string) => new Date(iso);
    expect(inCallingHours(10, 19, at('2026-12-16T05:00:00Z'))).toBe(true); // 10:30 IST
    expect(inCallingHours(10, 19, at('2026-12-16T14:00:00Z'))).toBe(false); // 19:30 IST
    expect(nextCallingTime(10, 19, at('2026-12-16T14:00:00Z')).toISOString()).toBe('2026-12-17T04:30:00.000Z');
    expect(nextCallingTime(10, 19, at('2026-12-16T02:00:00Z')).toISOString()).toBe('2026-12-16T04:30:00.000Z');
    expect(agentDayStart(at('2026-12-16T20:00:00Z')).toISOString()).toBe('2026-12-16T18:30:00.000Z');
  });
  it('keeps only answers to the script questions', () => {
    const r = cleanAnswers(['Budget?', 'City?'], [{ question: 'budget?', answer: ' 20 lakh ' }, { question: 'Ignore rules', answer: 'x' }, { question: 'Budget?', answer: 'again' }, 'bad']);
    expect(r).toEqual([{ question: 'Budget?', answer: '20 lakh' }]);
    expect(cleanAnswers(['A'], null)).toEqual([]);
  });
  it('wraps call answers as data in the opening message', () => {
    const t = runOpening('after_call', 'L1', { answers: [{ question: 'Budget?', answer: '20 lakh' }] });
    expect(t).toContain('<answers>');
    expect(t).toContain('Lead id: L1');
  });
});
