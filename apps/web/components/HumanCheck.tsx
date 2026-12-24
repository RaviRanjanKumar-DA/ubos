'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isOwnHost } from '@ubos/shared';
import { affiliateRef, noteAffiliateLink } from '@/lib/affiliate';

/**
 * Spam protection for public forms (toolkit point 14), matching apps/api/src/common/bot-guard.ts:
 * a hidden box bots fill (_hp), how long the form was open (_t) and, when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set at
 * build time, a free Cloudflare Turnstile check (_ts). Usage:
 *   const human = useHumanCheck();
 *   ...body: { ...values, ...human.fields() }   then human.reset() after a failed send
 * It also sends the affiliate link the visitor came through (_ref, see lib/affiliate.ts).
 *   <HumanCheck check={human} />                 inside the <form>, above the send button
 */

// Turnstile keys work only on the names they were made for, so it stays off on customers' own domains (8.9). The API then
// goes by the hidden box and the timer, as for lead forms of outside websites.
const OURS = typeof window === 'undefined' || isOwnHost(window.location.host, process.env.NEXT_PUBLIC_SITE_URL || '');
const SITE_KEY = OURS ? process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '' : '';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render(el: HTMLElement, o: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id: string): void;
}
declare global {
  interface Window { turnstile?: Turnstile }
}

let loading: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error('Turnstile did not load')); };
    document.head.appendChild(s);
  });
  return loading;
}

export interface HumanCheckState {
  /** The extra fields to send with the form. */
  fields: () => { _hp: string; _t: number; _ts?: string; _ref?: string };
  /** Turnstile tokens work once: call after a send the server refused, so the person can try again. */
  reset: () => void;
  /** False while the Turnstile check is still running (only when Turnstile is on). */
  ready: boolean;
  /** @internal */ bind: { hp: string; setHp: (v: string) => void; setToken: (t: string) => void; widget: React.MutableRefObject<string | null> };
}

export function useHumanCheck(): HumanCheckState {
  const opened = useRef(0);
  const [hp, setHp] = useState('');
  const [token, setToken] = useState('');
  const widget = useRef<string | null>(null);
  useEffect(() => { opened.current = Date.now(); noteAffiliateLink(); }, []);
  const fields = useCallback(() => ({ _hp: hp, _t: opened.current ? Date.now() - opened.current : 0, ...(token ? { _ts: token } : {}), ...affiliateRef() }), [hp, token]);
  const reset = useCallback(() => {
    setToken('');
    if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
  }, []);
  return { fields, reset, ready: !SITE_KEY || !!token, bind: { hp, setHp, setToken, widget } };
}

/**
 * The hidden box and, when on, the Turnstile check. Put it inside the form, above the send button.
 * The check is drawn when this mounts and removed when it unmounts, so a form shown again gets a fresh one.
 */
export function HumanCheck({ check }: { check: HumanCheckState }) {
  const { hp, setHp, setToken, widget } = check.bind;
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!SITE_KEY) return;
    let gone = false;
    loadTurnstile().then(() => {
      if (gone || !box.current || !window.turnstile) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: SITE_KEY, size: 'flexible', theme: 'auto',
        callback: (t: string) => setToken(t),
        'expired-callback': () => setToken(''),
        'error-callback': () => setToken(''),
      });
    }).catch(() => undefined);
    return () => {
      gone = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
      setToken('');
    };
  }, [setToken, widget]);
  return (
    <>
      {/* Hidden from people (off screen, skipped by keyboard and screen readers); bots fill every box. */}
      <input type="text" name="website_url" value={hp} onChange={(e) => setHp(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true"
        style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }} />
      {SITE_KEY && <div ref={box} className="human-check" style={{ margin: '8px 0 12px', minHeight: 65 }} />}
    </>
  );
}
