/** Small display helpers for the Platform Console owner panel (numbers come from the API's @ubos/shared calculations). */
import type { Tone } from '@ubos/ui/kit';

export const istDate = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const istDateTime = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export const BUCKETS: Record<string, { label: string; tone: Tone }> = {
  due7: { label: 'Ends within 7 days', tone: 'bad' },
  due30: { label: 'Ends within 30 days', tone: 'warn' },
  grace: { label: 'Grace days', tone: 'bad' },
  expired: { label: 'Paused', tone: 'grey' },
  trial: { label: 'Trial', tone: 'warn' },
  active: { label: 'Active', tone: 'ok' },
};

/** "Dec 26" from "2026-12". */
export const monthLabel = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Change against the previous value, as "+12%" / "−5%", or null when there is nothing to compare with. */
export function changePct(now: number, before: number): string | null {
  if (!before) return null;
  const p = Math.round(((now - before) / before) * 100);
  return `${p >= 0 ? '+' : '−'}${Math.abs(p)}%`;
}

/** Bar heights as a share of the largest value (0–100). */
export const barShares = (values: number[]) => {
  const max = Math.max(0, ...values);
  return values.map((v) => (max ? Math.max(2, Math.round((v / max) * 100)) : 0));
};

/** A short device description from a browser user agent. */
export function deviceName(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

/** "18 Dec" from "2026-12-18". */
export const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
