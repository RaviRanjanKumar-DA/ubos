import bcrypt from 'bcryptjs';
import { randomToken } from './crypto';

export const PASSWORD_COST = 12;
let decoy: Promise<string> | null = null;

/**
 * Checks a password. For an unknown person (no hash) the same work is done against a throwaway hash, so the time the
 * answer takes does not tell which emails, usernames or mobiles have an account.
 */
export async function checkPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  const against = hash ?? (await (decoy ??= bcrypt.hash(randomToken(16), PASSWORD_COST)));
  return (await bcrypt.compare(password, against)) && !!hash;
}
