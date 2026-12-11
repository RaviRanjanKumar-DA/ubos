/**
 * Where the API runs. Development conveniences (localhost stand-ins, private addresses for webhooks, no IP throttles
 * for LAN clients) switch on only when this machine says so explicitly: APP_ENV=development, or NODE_ENV=development
 * or test. Anything else — including a server where NODE_ENV was simply never set — gets the safe production behaviour.
 */
export function isDevMode(): boolean {
  return process.env.APP_ENV === 'development' || process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
}

/** Outside development, refuse to start with placeholder or short secrets (they would make every token forgeable). */
export function assertStrongSecrets() {
  if (isDevMode()) return;
  const weak: string[] = [];
  for (const k of ['JWT_ACCESS_SECRET', 'JWT_PLATFORM_SECRET']) {
    const v = process.env[k] ?? '';
    if (v.length < 32 || /not-for-production|change-?me|secret$/i.test(v)) weak.push(k);
  }
  if (process.env.JWT_ACCESS_SECRET && process.env.JWT_ACCESS_SECRET === process.env.JWT_PLATFORM_SECRET) weak.push('JWT_PLATFORM_SECRET (same as JWT_ACCESS_SECRET)');
  const key = process.env.ENCRYPTION_KEY ?? '';
  if (!/^[0-9a-fA-F]{64}$/.test(key) || /^(.)\1+$/.test(key)) weak.push('ENCRYPTION_KEY');
  if (weak.length) throw new Error(`Weak or placeholder secrets: ${weak.join(', ')}. Generate long random values (see .env.example), or set APP_ENV=development on a developer machine.`);
}

/**
 * Key change safety (6.9): once an old encryption key is kept for decrypting, lookup hashes (unsubscribe and click
 * links already sent, PAN search) must keep their own key, or they would all stop matching.
 */
export function assertKeyRing() {
  const old = (process.env.ENCRYPTION_KEYS_OLD ?? '').trim();
  if (old && !process.env.LOOKUP_HASH_KEY) {
    throw new Error('ENCRYPTION_KEYS_OLD is set but LOOKUP_HASH_KEY is not. Set LOOKUP_HASH_KEY to the first ENCRYPTION_KEY this server ever used (see docs/SECURITY_OPERATIONS.md).');
  }
  const k = process.env.LOOKUP_HASH_KEY;
  if (k && (!/^[0-9a-fA-F]{64}$/.test(k) || (!isDevMode() && /^(.)\1+$/.test(k)))) throw new Error('LOOKUP_HASH_KEY must be 32 bytes of random hex');
}
