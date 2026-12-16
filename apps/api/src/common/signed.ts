import { createHmac, timingSafeEqual } from 'crypto';

/** `X-UBOS-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">` — the format of every UBOS webhook. */
export function signBody(key: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', key).update(`${t}.${body}`).digest('hex')}`;
}

/** Checks a signature over the exact bytes received; anything older than 5 minutes is refused (replays). */
export function verifySigned(key: string, raw: Buffer, header: string | undefined, now = Date.now()) {
  const m = /^t=(\d{9,11}),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!m) return false;
  if (Math.abs(now / 1000 - Number(m[1])) > 300) return false;
  const want = createHmac('sha256', key).update(`${m[1]}.`).update(raw).digest();
  const got = Buffer.from(m[2], 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}
