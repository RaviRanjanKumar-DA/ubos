import { ForbiddenException } from '../http/exceptions';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { PrismaClient } from '@ubos/database';
import { LICENCE_PREFIX, LICENCE_STATE_TEXT, licenceAllows, licenceProblems, licenceState, type LicencePayload, type LicenceState } from '@ubos/shared';

/**
 * Slice 7.7: self-hosted edition. SELF_HOSTED=true turns it on; UBOS_LICENCE holds the licence the UBOS owner issued
 * and LICENCE_PUBLIC_KEY the owner's public key (both put in .env by the installer). Checked offline at every use:
 * no call home, nothing about the install's data leaves the server.
 */
export const isSelfHosted = () => process.env.SELF_HOSTED === 'true';

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** A new Ed25519 key pair: public as base64 SPKI DER (goes into packages), private as PKCS8 PEM (stored encrypted). */
export function newSigningKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
}

export function signLicence(privatePem: string, payload: LicencePayload) {
  const body = `${LICENCE_PREFIX}.${b64u(JSON.stringify(payload))}`;
  return `${body}.${b64u(sign(null, Buffer.from(body), createPrivateKey(privatePem)))}`;
}

/** Decodes and checks a licence token against a public key. Never throws. */
export function readLicence(token: string | undefined, publicKeyB64: string | undefined): { payload: LicencePayload | null; error: string | null } {
  if (!token?.trim()) return { payload: null, error: null };
  if (!publicKeyB64?.trim()) return { payload: null, error: 'LICENCE_PUBLIC_KEY is not set' };
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== LICENCE_PREFIX) return { payload: null, error: 'Not a UBOS licence' };
  try {
    const key = createPublicKey({ key: Buffer.from(publicKeyB64.trim(), 'base64'), format: 'der', type: 'spki' });
    if (!verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) return { payload: null, error: 'Signature does not match' };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as LicencePayload;
    const problems = licenceProblems(payload);
    return problems.length ? { payload: null, error: problems.join(', ') } : { payload, error: null };
  } catch {
    return { payload: null, error: 'Licence could not be read' };
  }
}

let cached: { token: string | undefined; key: string | undefined; r: ReturnType<typeof readLicence> } | null = null;
/** The install's licence and where it stands today. */
export function edition(now = new Date()) {
  const token = process.env.UBOS_LICENCE, key = process.env.LICENCE_PUBLIC_KEY;
  if (!cached || cached.token !== token || cached.key !== key) cached = { token, key, r: readLicence(token, key) };
  const { payload, error } = cached.r;
  const state: LicenceState = error ? 'invalid' : licenceState(payload, now);
  return { selfHosted: isSelfHosted(), state, stateText: LICENCE_STATE_TEXT[state], payload, error };
}

/** On a self-hosted install, refuses a new user / organization the licence does not cover (all organizations count). */
export async function assertInstallAllows(platform: PrismaClient, kind: 'user' | 'org', adding = 1) {
  if (!isSelfHosted()) return;
  const e = edition();
  const used = kind === 'user' ? await platform.user.count({ where: { isActive: true, tenant: { sandboxOfId: null } } }) : await platform.tenant.count({ where: { status: { not: 'cancelled' }, sandboxOfId: null } });
  if (licenceAllows(kind, e.state, e.payload, used + adding - 1)) return;
  const what = kind === 'user' ? `${e.payload?.maxUsers ?? 0} active users` : `${e.payload?.maxOrgs ?? 0} organizations`;
  throw new ForbiddenException({
    code: 'INSTALL_LICENCE_LIMIT',
    message: e.payload && (e.state === 'active' || e.state === 'grace') ? `This UBOS server's licence covers ${what}. Ask your UBOS provider for a bigger licence.` : `This UBOS server has no valid licence (${e.stateText.toLowerCase()}). Ask your UBOS provider for one.`,
  });
}

/** How many more active users the install's licence allows (Infinity when not self-hosted). */
export async function installFreeUsers(platform: PrismaClient) {
  if (!isSelfHosted()) return Number.POSITIVE_INFINITY;
  const e = edition();
  if (!licenceAllows('user', e.state, e.payload, 0)) return 0;
  return Math.max(0, e.payload!.maxUsers - (await platform.user.count({ where: { isActive: true, tenant: { sandboxOfId: null } } })));
}

let version: string | null = null;
/** The running UBOS version: APP_VERSION, else the VERSION file a package carries (next to the code or above it), else apps/api/package.json. */
export function appVersion() {
  if (version) return version;
  version = process.env.APP_VERSION || null;
  for (let dir = __dirname, i = 0; !version && i < 5; dir = join(dir, '..'), i++) {
    try { version = readFileSync(join(dir, 'VERSION'), 'utf8').trim() || null; } catch { /* not here */ }
  }
  if (!version) { try { version = (JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version: string }).version; } catch { version = '0.0.0'; } }
  return version;
}
