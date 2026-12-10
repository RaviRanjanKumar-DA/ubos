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
