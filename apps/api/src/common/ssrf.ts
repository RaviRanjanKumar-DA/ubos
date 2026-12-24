import { HttpException } from '../http/exceptions';
import { lookup as resolve } from 'dns';
import { lookup } from 'dns/promises';
import { BlockList, isIP, type LookupFunction } from 'net';
import { Agent } from 'undici';
import { isDevMode } from './env';

/**
 * Outbound requests to addresses users or admins typed (webhooks, sheets, SMS gateways, recordings, API templates)
 * must never reach this server, its private network or the cloud metadata service (SSRF).
 */
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:db8::', 32],
  ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, bits, 'ipv6');

/** True for loopback, private, link-local, carrier-grade NAT, metadata, multicast and reserved addresses (IPv4 and IPv6, incl. IPv4-mapped). */
export function isPrivateAddress(ip: string): boolean {
  const a = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v = isIP(a);
  if (v === 4) return blocked.check(a, 'ipv4');
  if (v !== 6) return true;
  // ::ffff:1.2.3.4 and ::ffff:0102:0304 reach the IPv4 address: check that instead.
  const mapped = a.toLowerCase().match(/^(?:0*:)*:?ffff:(?:0+:)?([0-9.]+|[0-9a-f]{1,4}:[0-9a-f]{1,4})$/);
  if (mapped) {
    const m = mapped[1];
    const v4 = m.includes('.') ? m : (() => { const [h, l] = m.split(':').map((x) => parseInt(x, 16)); return [h >> 8, h & 255, l >> 8, l & 255].join('.'); })();
    return isIP(v4) !== 4 || blocked.check(v4, 'ipv4');
  }
  return blocked.check(a, 'ipv6');
}

const privateAllowed = (opts: { allowPrivate?: boolean }) => !!opts.allowPrivate || isDevMode() || process.env.ALLOW_PRIVATE_WEBHOOKS === 'true';

/**
 * Name lookup for the connection itself: the address that is checked is the address that is connected to. Without it a
 * name could answer with a public address for the check and a private one a moment later (DNS rebinding).
 */
export const publicLookup: LookupFunction = (host, options, done) => {
  resolve(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '', 0);
    if (!found.length || found.some((a) => isPrivateAddress(a.address))) return done(Object.assign(new Error('This address is not reachable from UBOS'), { code: 'PRIVATE_URL' }), '', 0);
    if (options.all) return (done as unknown as (e: null, a: typeof found) => void)(null, found);
    done(null, found[0].address, found[0].family);
  });
};
let guarded: Agent | null = null;

/** Headers that may follow a redirect to another site. Keys and tokens stay with the site they were meant for. */
const HARMLESS = ['accept', 'content-type', 'range', 'user-agent'];

/** Private addresses are allowed only on a development machine or when ALLOW_PRIVATE_WEBHOOKS=true. */
export async function assertPublicUrl(url: string, opts: { allowPrivate?: boolean } = {}) {
  let u: URL;
  try { u = new URL(url); } catch { throw new HttpException({ code: 'INVALID_URL', message: 'Invalid URL' }, 400); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new HttpException({ code: 'INVALID_URL', message: 'Only http(s) URLs are allowed' }, 400);
  if (privateAllowed(opts)) return;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!ips.length || ips.some(isPrivateAddress)) throw new HttpException({ code: 'PRIVATE_URL', message: 'This address is not reachable from UBOS' }, 400);
}

/**
 * fetch() for user-supplied addresses: checks the address, and follows redirects itself (at most 5), checking every
 * hop — a public page that redirects to 169.254.169.254 or localhost is refused. Pass redirect: 'manual' to get the
 * 3xx answer back instead of following it.
 */
export async function publicFetch(url: string, init: RequestInit = {}, opts: { allowPrivate?: boolean } = {}): Promise<Response> {
  let current = url;
  let req: RequestInit = { ...init };
  for (let hop = 0; ; hop++) {
    await assertPublicUrl(current, opts);
    const via = privateAllowed(opts) ? {} : { dispatcher: (guarded ??= new Agent({ connect: { lookup: publicLookup } })) };
    const res = await fetch(current, { ...req, redirect: 'manual', ...via } as RequestInit);
    const loc = res.headers.get('location');
    if (init.redirect === 'manual' || res.status < 300 || res.status >= 400 || !loc) return res;
    if (hop >= 5) throw new Error('Too many redirects');
    await res.body?.cancel().catch(() => undefined);
    const next = new URL(loc, current);
    if (next.origin !== new URL(current).origin) req = { ...req, headers: [...new Headers(req.headers)].filter(([k]) => HARMLESS.includes(k)) };
    current = next.toString();
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && req.method && req.method.toUpperCase() !== 'GET' && req.method.toUpperCase() !== 'HEAD')) {
      req = { ...req, method: 'GET', body: undefined };
    }
  }
}
