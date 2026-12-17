import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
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


/**
 * Authenticator codes (TOTP, RFC 6238: HMAC-SHA1, 6 digits, 30-second steps), written here on Node's crypto instead of
 * the otplib package (whose v12 is deprecated). Checked against the RFC 6238 test vectors in apps/api/test/totp.test.ts (yarn test).
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_S = 30;
const DIGITS = 6;
/** Codes from one step before or after are accepted too (phone clocks drift). */
const WINDOW = 1;

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32 secret');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** A new random secret: 20 bytes, base32 (what authenticator apps expect). */
export function totpSecret(): string {
  return base32Encode(randomBytes(20));
}

function hotp(key: Buffer, counter: number, digits = DIGITS, algo: 'sha1' | 'sha256' | 'sha512' = 'sha1'): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac(algo, key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** The code for a time (default now). `key`/`digits`/`algo` only for the RFC test vectors. */
export function totpCode(secret: string, at = Date.now(), opts: { key?: Buffer; digits?: number; algo?: 'sha1' | 'sha256' | 'sha512' } = {}): string {
  return hotp(opts.key ?? base32Decode(secret), Math.floor(at / 1000 / STEP_S), opts.digits, opts.algo);
}

/** True when `code` is the current code (or one step either side). Constant-time compare. */
export function totpCheck(code: string, secret: string, at = Date.now()): boolean {
  if (!/^\d{6}$/.test(String(code ?? ''))) return false;
  let key: Buffer;
  try { key = base32Decode(secret); } catch { return false; }
  const step = Math.floor(at / 1000 / STEP_S);
  let ok = false;
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const want = Buffer.from(hotp(key, step + d));
    if (timingSafeEqual(want, Buffer.from(code))) ok = true;
  }
  return ok;
}

/** otpauth:// link for the QR code an authenticator app scans. */
export function totpUri(account: string, issuer: string, secret: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;
}
