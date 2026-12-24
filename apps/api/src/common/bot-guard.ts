import { BadRequestException } from '../http/exceptions';
import { Logger } from './logger';
import { ctx } from './context';
import { isDevMode } from './env';
import { rateLimit } from './rate-limit';

/**
 * Spam protection for public forms (toolkit point 14). Every public form sends three extra fields:
 *   _hp — a hidden "website" box people never see; bots fill every box.
 *   _t  — milliseconds the form was open before it was sent; a person needs at least a second or two.
 *   _ts — Cloudflare Turnstile token, only when TURNSTILE_SECRET_KEY is set (free; the web build gets
 *         NEXT_PUBLIC_TURNSTILE_SITE_KEY). Without the key the first two checks still run.
 *   _ref — not a spam check: the code of the affiliate link the visitor came through (8.5), kept in the request context.
 * Old embeds that send none of these still work (honeypot and timer are skipped when the field is absent).
 * With Turnstile on, a token is required everywhere except lead forms (see tokenOptional).
 */

export type BotVerdict = 'human' | 'bot';

const MIN_FILL_MS = Number(process.env.FORM_MIN_FILL_MS ?? 1500);
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const log = new Logger('BotGuard');

/** Turnstile is on when the server has its secret key. */
export function turnstileOn() {
  return !!process.env.TURNSTILE_SECRET_KEY;
}

/** Honeypot and timer only (no network). 'bot' means: pretend success, save nothing. */
export function quickVerdict(body: unknown): BotVerdict {
  if (!body || typeof body !== 'object') return 'human';
  const b = body as Record<string, unknown>;
  if (b._hp !== undefined && b._hp !== null && String(b._hp).trim() !== '') return 'bot';
  if (b._t !== undefined && b._t !== null && b._t !== '') {
    const ms = Number(b._t);
    if (!Number.isFinite(ms) || ms < MIN_FILL_MS) return 'bot';
  }
  return 'human';
}

/** Asks Cloudflare whether the Turnstile token is good. A Cloudflare outage lets the form through (logged), a bad token does not. */
async function turnstileOk(token: unknown, ip: string): Promise<boolean> {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  // A stand-in address is only for tests on a development machine.
  const url = isDevMode() && process.env.TURNSTILE_VERIFY_URL ? process.env.TURNSTILE_VERIFY_URL : VERIFY_URL;
  try {
    const form = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY!, response: token });
    if (ip) form.set('remoteip', ip);
    const r = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = (await r.json()) as { success?: boolean };
    return j.success === true;
  } catch (e) {
    log.warn(`Turnstile check could not run (${e instanceof Error ? e.message : e}); letting the form through`);
    return true;
  }
}

/**
 * Full check for a public form. Returns 'bot' for the silent cases (caller answers as if it worked, saves nothing);
 * throws 400 HUMAN_CHECK_FAILED when Turnstile is on and the token is missing or wrong, so a real person can retry.
 */
export async function checkHuman(body: unknown, ip: string, scope: string, opts: { tokenOptional?: boolean } = {}): Promise<BotVerdict> {
  const ref = body && typeof body === 'object' ? (body as Record<string, unknown>)._ref : undefined;
  if (typeof ref === 'string') ctx().affiliateRef = ref;
  if (quickVerdict(body) === 'bot') {
    // Count silent drops too, so one address can't hammer a form at full speed.
    rateLimit(`bot:${scope}:${ip}`, 30);
    return 'bot';
  }
  if (turnstileOn()) {
    const token = body && typeof body === 'object' ? (body as Record<string, unknown>)._ts : undefined;
    // Lead forms are also posted by customers' own website forms and scripts, which can't show Turnstile:
    // there a token is checked when sent, and the hidden box, timer and per-IP limits cover the rest.
    if (opts.tokenOptional && (token === undefined || token === null || token === '')) return 'human';
    if (!(await turnstileOk(token, ip))) {
      throw new BadRequestException({ code: 'HUMAN_CHECK_FAILED', message: 'Please complete the "I am human" check and try again' });
    }
  }
  return 'human';
}

/** Removes the spam-check fields so they never reach a lead, remark or custom field. */
export function withoutBotFields<T extends Record<string, unknown>>(body: T): T {
  if (!body || typeof body !== 'object') return body;
  const { _hp, _t, _ts, _ref, ...rest } = body as Record<string, unknown>;
  void _hp; void _t; void _ts; void _ref;
  return rest as T;
}
