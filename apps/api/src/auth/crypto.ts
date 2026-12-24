import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const randomCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Compares two hashes in constant time, so the answer time tells nothing about how close a guess was. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const HEX64 = /^[0-9a-fA-F]{64}$/;
const kid = (k: Buffer) => createHash('sha256').update(k).digest('hex').slice(0, 8);
let cache: { raw: string; current: Buffer; old: Buffer[]; byId: Map<string, Buffer> } | null = null;

/**
 * The key ring (6.9): ENCRYPTION_KEY encrypts everything new; ENCRYPTION_KEYS_OLD (comma separated) only decrypts
 * what was written before a key change, until the platform re-encryption run has moved it to the current key.
 */
export function keyRing() {
  const raw = `${process.env.ENCRYPTION_KEY ?? ''}|${process.env.ENCRYPTION_KEYS_OLD ?? ''}`;
  if (cache?.raw === raw) return cache;
  const hex = process.env.ENCRYPTION_KEY ?? '';
  if (!HEX64.test(hex)) throw new Error('ENCRYPTION_KEY must be 32 bytes of hex');
  const current = Buffer.from(hex, 'hex');
  const old = (process.env.ENCRYPTION_KEYS_OLD ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((h) => {
    if (!HEX64.test(h)) throw new Error('ENCRYPTION_KEYS_OLD must be 32-byte hex keys, comma separated');
    return Buffer.from(h, 'hex');
  }).filter((k) => !k.equals(current));
  const byId = new Map([current, ...old].map((k) => [kid(k), k] as const));
  cache = { raw, current, old, byId };
  return cache;
}
const key = () => keyRing().current;
export const currentKeyId = () => kid(keyRing().current);

/** AES-256-GCM for secrets at rest. "v2.<key id>.<iv>.<tag>.<data>"; older "v1" values carry no key id. */
export function encrypt(plain: string): string {
  const k = key();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v2', kid(k), iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}

function open(k: Buffer, iv: string, tag: string, data: string) {
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

export function decrypt(blob: string): string {
  const parts = blob.split('.');
  const ring = keyRing();
  if (parts[0] === 'v2' && parts.length === 5) {
    const k = ring.byId.get(parts[1]);
    if (!k) throw new Error('This value was encrypted with a key that is no longer configured');
    return open(k, parts[2], parts[3], parts[4]);
  }
  if (parts[0] !== 'v1' || parts.length !== 4) throw new Error('Unknown ciphertext version');
  // v1 has no key id: the authentication tag tells which key fits.
  for (const k of [ring.current, ...ring.old]) {
    try { return open(k, parts[1], parts[2], parts[3]); } catch { /* try the next key */ }
  }
  throw new Error('No configured key decrypts this value');
}

/** True when a stored value should be re-encrypted with the current key (old format or an old key). */
export function needsReencrypt(blob: string): boolean {
  const parts = blob.split('.');
  return parts[0] === 'v1' || (parts[0] === 'v2' && parts[1] !== currentKeyId());
}

/**
 * Lookup hashes (PAN search, unsubscribe and click links already sent, one-time codes) must not change when the
 * encryption key does, so they use LOOKUP_HASH_KEY once it is set (the old ENCRYPTION_KEY, at the first key change).
 */
function lookupKey() {
  const h = process.env.LOOKUP_HASH_KEY;
  if (h) { if (!HEX64.test(h)) throw new Error('LOOKUP_HASH_KEY must be 32 bytes of hex'); return Buffer.from(h, 'hex'); }
  return key();
}

/** Keyed hash for exact-match lookups of sensitive identifiers (PAN) without storing them in readable form. */
export function keyedHash(value: string): string {
  return createHmac('sha256', lookupKey()).update(value).digest('hex');
}
