// Authenticator codes (apps/api/src/auth/totp.ts) against the RFC 6238 appendix B test vectors and the RFC 4648 base32
// examples. Run by `yarn test` (node --test, TypeScript types stripped by Node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, base32Encode, totpCheck, totpCode, totpSecret, totpUri } from '../src/auth/totp.ts';

const vectors: [number, string, string, string][] = [
  // seconds since 1970, SHA1, SHA256, SHA512 (8 digits)
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];
const k1 = Buffer.from('12345678901234567890');
const k256 = Buffer.from('12345678901234567890123456789012');
const k512 = Buffer.from('1234567890123456789012345678901234567890123456789012345678901234');

test('RFC 6238 test vectors (SHA1, SHA256, SHA512)', () => {
  for (const [t, s1, s256, s512] of vectors) {
    assert.equal(totpCode('', t * 1000, { key: k1, digits: 8 }), s1);
    assert.equal(totpCode('', t * 1000, { key: k256, digits: 8, algo: 'sha256' }), s256);
    assert.equal(totpCode('', t * 1000, { key: k512, digits: 8, algo: 'sha512' }), s512);
  }
});

test('base32 round trip and RFC 4648 examples', () => {
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Decode('MZXW6YTBOI').toString(), 'foobar');
  assert.equal(base32Decode('mzxw 6ytb-oi======').toString(), 'foobar');
  assert.throws(() => base32Decode('M1'));
  const s = totpSecret();
  assert.match(s, /^[A-Z2-7]{32}$/);
  assert.equal(base32Encode(base32Decode(s)), s);
});

test('check accepts the current code and one step either side, nothing else', () => {
  const secret = 'JBSWY3DPEHPK3PXP'; // a 16-character secret like the old library made
  const now = 1_800_000_015_000;
  const code = (dt: number) => totpCode(secret, now + dt * 1000);
  assert.ok(totpCheck(code(0), secret, now));
  assert.ok(totpCheck(code(-30), secret, now));
  assert.ok(totpCheck(code(30), secret, now));
  assert.ok(!totpCheck(code(-90), secret, now) || code(-90) === code(0));
  assert.ok(!totpCheck(code(90), secret, now) || code(90) === code(0));
  for (const bad of ['', '12345', '1234567', 'abcdef', ' 12345', null as unknown as string]) assert.ok(!totpCheck(bad, secret, now));
  assert.ok(!totpCheck(code(0), 'not base32!', now));
});

test('otpauth link for authenticator apps', () => {
  assert.equal(totpUri('a@b.in', 'UBOS (Acme & Co)', 'JBSWY3DPEHPK3PXP'),
    'otpauth://totp/UBOS%20(Acme%20%26%20Co)%3Aa%40b.in?secret=JBSWY3DPEHPK3PXP&issuer=UBOS%20(Acme%20%26%20Co)&algorithm=SHA1&digits=6&period=30');
});
