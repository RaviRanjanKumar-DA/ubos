/**
 * An authenticator code is valid for about a minute; once it has signed someone in it cannot be used again (stops
 * a code seen over someone's shoulder or captured by a phishing page from being replayed). One API instance.
 */
const usedTotp = new Map<string, number>();
export function codeAlreadyUsed(userId: string, code: string): boolean {
  const now = Date.now();
  for (const [k, exp] of usedTotp) if (exp < now) usedTotp.delete(k);
  const key = `${userId}:${code}`;
  if (usedTotp.has(key)) return true;
  usedTotp.set(key, now + 120_000);
  return false;
}

