'use client';

import { useEffect, useState } from 'react';

/** Light, dark, or follow the device. Kept per browser; applies inside the app only (public pages stay light). */
export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'ubos.theme';

export function readTheme(): ThemeChoice {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; }
}
const resolve = (c: ThemeChoice) => (c === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : c);
const apply = (c: ThemeChoice) => { document.documentElement.dataset.theme = resolve(c); };

/** Applies the saved theme while the app is open, follows the device in "system", and clears it on leaving. */
export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>('system');
  useEffect(() => {
    const c = readTheme();
    setChoice(c); apply(c);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (readTheme() === 'system') apply('system'); };
    mq.addEventListener('change', onChange);
    return () => { mq.removeEventListener('change', onChange); delete document.documentElement.dataset.theme; };
  }, []);
  const set = (c: ThemeChoice) => { try { localStorage.setItem(KEY, c); } catch { /* private window */ } setChoice(c); apply(c); };
  return { choice, set };
}
