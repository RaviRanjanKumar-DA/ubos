import { ACTION_STATUS, RUN_STATUS, VOICE_STATUS, type AgentTool } from '@ubos/shared';
import type { Tone } from '@/components/ui';

export type { AgentTool };
export interface Agent {
  id: string; workspaceId: string; businessLine: string; name: string; goal: string; tools: AgentTool[]; askFirst: AgentTool[]; trigger: string;
  staleDays: number | null; onlyStageIds: string[]; maxSteps: number; runsPerDay: number; runAsUserId: string; runAs: string;
  voice: { greeting: string; questions: string[]; language: string } | null; callsPerDay: number; callFrom: number; callTo: number; isActive: boolean;
  last24h: Record<string, number>;
}
export interface ToolMeta { key: AgentTool; label: string; write: boolean; always: boolean }
export interface AgentsData {
  aiReady: boolean; voiceReady: boolean; canManage: boolean; pending: number;
  businessLines: { id: string; name: string; canManage: boolean }[]; tools: ToolMeta[]; triggers: { value: string; label: string }[];
  limits: { maxSteps: { min: number; max: number }; runsPerDay: { min: number; max: number }; callsPerDay: { min: number; max: number }; staleDays: { min: number; max: number }; questions: number };
  agents: Agent[];
}
export interface Action { id: string; tool: string; label: string; text: string; status: keyof typeof ACTION_STATUS; error: string | null; at: string }
export interface Run { id: string; agentId: string; agent: string; leadId: string; lead: string; trigger: string; status: keyof typeof RUN_STATUS; steps: number; tokens: number; summary: string | null; error: string | null; queuedAt: string; endedAt: string | null; actions: Action[] }
export interface Approval extends Action { why: string | null; agent: string; leadId: string; lead: string; runId: string }
export interface VoiceCall { id: string; leadId: string; lead: string; status: keyof typeof VOICE_STATUS; callAt: string; durationSec: number; answers: { question: string; answer: string }[] | null; error: string | null }

export interface AgentForm {
  workspaceId: string; name: string; goal: string; tools: AgentTool[]; askFirst: AgentTool[]; trigger: string; staleDays: string;
  maxSteps: string; runsPerDay: string; runAsUserId: string; greeting: string; questions: string; language: string; callsPerDay: string; callFrom: string; callTo: string; isActive: boolean;
}

export const emptyAgent = (workspaceId: string, me: string): AgentForm => ({
  workspaceId, name: '', goal: '', tools: ['get_lead', 'list_stages', 'add_lead_note', 'schedule_follow_up'], askFirst: [], trigger: 'manual', staleDays: '7',
  maxSteps: '8', runsPerDay: '50', runAsUserId: me, greeting: '', questions: '', language: 'english', callsPerDay: '20', callFrom: '10', callTo: '19', isActive: true,
});

export const formFrom = (a: Agent): AgentForm => ({
  workspaceId: a.workspaceId, name: a.name, goal: a.goal, tools: a.tools, askFirst: a.askFirst, trigger: a.trigger, staleDays: String(a.staleDays ?? 7),
  maxSteps: String(a.maxSteps), runsPerDay: String(a.runsPerDay), runAsUserId: a.runAsUserId, greeting: a.voice?.greeting ?? '', questions: (a.voice?.questions ?? []).join('\n'),
  language: a.voice?.language ?? 'english', callsPerDay: String(a.callsPerDay), callFrom: String(a.callFrom), callTo: String(a.callTo), isActive: a.isActive,
});

/** The request body for saving an agent (the API checks and clamps everything again). */
export function bodyFrom(f: AgentForm) {
  const calls = f.tools.includes('call_lead');
  return {
    workspaceId: f.workspaceId, name: f.name, goal: f.goal, tools: f.tools, askFirst: f.askFirst.filter((t) => f.tools.includes(t)), trigger: f.trigger,
    staleDays: f.trigger === 'stale_lead' ? Number(f.staleDays) || 7 : null, maxSteps: Number(f.maxSteps) || 8, runsPerDay: Number(f.runsPerDay) || 50, runAsUserId: f.runAsUserId,
    voice: calls ? { greeting: f.greeting, questions: f.questions.split('\n').map((q) => q.trim()).filter(Boolean), language: f.language } : null,
    callsPerDay: Number(f.callsPerDay) || 20, callFrom: Number(f.callFrom), callTo: Number(f.callTo), isActive: f.isActive,
  };
}

export const runTone = (s: string): Tone => (s === 'done' ? 'ok' : s === 'failed' ? 'bad' : s === 'queued' || s === 'running' ? 'brand' : 'warn');
export const actionTone = (s: string): Tone => (s === 'done' || s === 'approved' ? 'ok' : s === 'pending' ? 'warn' : s === 'rejected' ? 'grey' : 'bad');
export const runText = (s: string) => RUN_STATUS[s as keyof typeof RUN_STATUS] ?? s;
export const actionText = (s: string) => ACTION_STATUS[s as keyof typeof ACTION_STATUS] ?? s;
export const voiceText = (s: string) => VOICE_STATUS[s as keyof typeof VOICE_STATUS] ?? s;
export const triggerText = (t: string) => ({ manual: 'Started by a person', new_lead: 'New lead', stale_lead: 'Quiet lead', after_call: 'After an AI call' } as Record<string, string>)[t] ?? t;
export const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
