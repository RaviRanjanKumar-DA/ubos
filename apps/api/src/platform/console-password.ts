import bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { appendAudit } from '@ubos/database';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { BadRequestException, HttpException } from '../http/exceptions';

/** Wrong current-password attempts per console user (one API instance; a restart clears it). */
const failedChecks = new Map<string, { start: number; count: number }>();
const CHECK_WINDOW_MS = 15 * 60_000;
const CHECK_MAX_FAILS = 5;

/**
 * Checks the signed-in person's own password before a sensitive change. After 5 wrong passwords in 15 minutes the
 * account's checks stop for the rest of that window, so a stolen session cannot be used to guess the password.
 */
export async function checkOwnPassword(db: DbService, hash: string, password: string | undefined) {
  const key = ctx().platformUserId!;
  const now = Date.now();
  const f = failedChecks.get(key);
  if (f && now - f.start < CHECK_WINDOW_MS && f.count >= CHECK_MAX_FAILS) throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many wrong passwords. Try again in 15 minutes.' }, 429);
  if (!password) throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Enter your current password' });
  if (!(await bcrypt.compare(password, hash))) {
    if (!f || now - f.start >= CHECK_WINDOW_MS) failedChecks.set(key, { start: now, count: 1 }); else f.count++;
    await appendAudit(db.platform, { tenantId: null, actorType: 'platform_user', actorId: key, ip: ctx().ip, entity: 'platform_user', entityId: key, action: 'platform.password_check_failed' });
    throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Your current password is wrong' });
  }
}

/** A first password that is easy to read out: no 0/O, 1/l/I. About 80 bits. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const firstPassword = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
