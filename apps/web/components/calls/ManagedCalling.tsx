'use client';

import { useEffect, useState } from 'react';
import { MANAGED_CALLING_NAME } from '@ubos/shared';
import { api } from '@/lib/api';

type Status = { on: false } | { on: true; numbers: string[]; usedMinutes: number; monthlyMinutes: number | null };

/** One line on the Calls page when this company calls through UBOS Calling: its numbers and this month's minutes. */
export function ManagedCalling() {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => { api<Status>('/api/v1/calls/managed').then(setS).catch(() => setS(null)); }, []);
  if (!s?.on) return null;
  return <p className="small mb-3"><span className="badge ok">{MANAGED_CALLING_NAME} on</span> {s.numbers.join(', ')} · {s.usedMinutes}{s.monthlyMinutes === null ? '' : ` of ${s.monthlyMinutes}`} minutes used this month</p>;
}
