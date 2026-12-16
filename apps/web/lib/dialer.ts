/** Web helpers for the predictive dialer (slice 7.6). Rules live in @ubos/shared/dialer. */
import { DIALER_AGENT_STATUS, DIALER_LIMITS } from '@ubos/shared';
import type { Tone } from '@/components/ui';

export { DIALER_LIMITS };
export const DIALER_POLL_MS = 2000;

/** "10 AM", "12 PM", "7 PM" for a 0–24 IST hour. */
export const hourLabel = (h: number) => (h === 0 || h === 24 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`);
/** Hours a campaign may call between (9 AM–9 PM IST). */
export const HOUR_CHOICES = Array.from({ length: 13 }, (_, i) => i + 9);
export const hoursText = (from: number, to: number) => `${hourLabel(from)} to ${hourLabel(to)} IST`;

export type AgentStatus = keyof typeof DIALER_AGENT_STATUS | 'away';
export const agentStatusLabel = (s: AgentStatus) => (s === 'away' ? 'Screen closed' : DIALER_AGENT_STATUS[s] ?? s);
export const AGENT_TONE: Record<AgentStatus, Tone> = { ready: 'brand', on_call: 'ok', wrap: 'warn', paused: 'grey', away: 'bad' };

/** Seconds since a moment, as "45s" or "3m 10s". */
export function waited(since: string | Date, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(since).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export interface DialerMe { status: 'ready' | 'on_call' | 'wrap' | 'paused' | null; label?: string; since?: string; campaign?: { id: string; name: string; status: string; hoursOpen: boolean; callFrom: number; callTo: number } | null; waiting?: number; ringing?: number }
export interface DialerLive {
  mode: string; pacing: number; maxAbandonPct: number; hoursOpen: boolean; callFrom: number; callTo: number; linesPerCaller: number; safe: boolean;
  today: { dialing: number; connected: number; abandoned: number; answered: number; attempts: number; noAnswer: number; abandonPct: number; answerPct: number };
  agents: { name: string; status: AgentStatus; since: string }[];
}
export interface DialerSettings { url: string | null; hasKey: boolean; fromNumber: string | null; isEnabled: boolean }
