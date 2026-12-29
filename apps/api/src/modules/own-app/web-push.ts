import { createPrivateKey, generateKeyPairSync } from 'crypto';
import jwt from 'jsonwebtoken';
import type { PrismaClient } from '@ubos/database';
import { decrypt, encrypt } from '../../auth/crypto';
import { isDevMode } from '../../common/env';
import { webBase } from '../connected/providers';

/** The push services of the browsers. An address given by a browser is only ever used when it belongs to one of them. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export function pushAddress(v: string): string | null {
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  const standin = isDevMode() ? process.env.CONNECT_STANDIN_URL : undefined;
  if (standin && u.origin === new URL(standin).origin) return u.href;
  return u.protocol === 'https:' && !u.port && !u.username && SERVICES.some((s) => s.test(u.hostname)) ? u.href : null;
}

interface Keys { publicKey: string; privateKey: string }
let keys: Keys | null = null;
/** The key pair of this installation, made at the first use. Two servers that start together end up with the same one. */
export async function pushKeys(p: PrismaClient): Promise<Keys> {
  if (keys) return keys;
  let row = await p.platformWebPush.findUnique({ where: { id: 'default' } });
  if (!row) {
    const made = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), jwk = made.publicKey.export({ format: 'jwk' });
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url');
    await p.platformWebPush.createMany({ data: [{ id: 'default', publicKey, privateEnc: encrypt(made.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()) }], skipDuplicates: true });
    row = await p.platformWebPush.findUniqueOrThrow({ where: { id: 'default' } });
  }
  return (keys = { publicKey: row.publicKey, privateKey: decrypt(row.privateEnc) });
}

/** Wakes one browser. Nothing is sent along: no name, number or text passes through Google, Apple or Mozilla. */
export async function wakeBrowser(k: Keys, address: string): Promise<'sent' | 'gone' | 'later'> {
  const token = jwt.sign({}, createPrivateKey(k.privateKey), { algorithm: 'ES256', audience: new URL(address).origin, subject: webBase(), expiresIn: '12h' });
  const res = await fetch(address, { method: 'POST', redirect: 'error', headers: { Authorization: `vapid t=${token}, k=${k.publicKey}`, TTL: '86400', Urgency: 'normal', 'Content-Length': '0' }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return !res ? 'later' : res.ok ? 'sent' : res.status === 404 || res.status === 410 ? 'gone' : 'later';
}
