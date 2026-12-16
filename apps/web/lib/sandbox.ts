'use client';

import { api, session } from '@/lib/api';

/** One sign-in per browser: going to the sandbox (or back to live) signs out here and opens the other organization's sign-in. */
export async function signInTo(org: string) {
  await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
  session.set(null);
  window.location.href = `/login?org=${encodeURIComponent(org)}`;
}

/** A column name as people read it: slaDays → SLA days. */
export function columnLabel(key: string) {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.replace(/\bsla\b/, 'SLA').replace(/^./, (c) => c.toUpperCase());
}
