import { connect } from 'node:tls';
import type { PlainResult, QuantumResult, SiteQuantum } from './security-checks';

/** The hybrid of today's X25519 and the quantum-safe ML-KEM-768: what Chrome, Firefox and iOS 26 offer. */
const GROUP = 'X25519MLKEM768';
const UNREACHABLE = new Set(['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT']);

/**
 * Offers a site only the quantum-safe key exchange: if the handshake completes, the site supports it. Nothing is sent,
 * so the certificate does not matter here.
 */
export function quantumSafe(host: string, port = 443, timeoutMs = 6_000): Promise<QuantumResult> {
  return new Promise((done) => {
    let socket: ReturnType<typeof connect>;
    const end = (r: QuantumResult) => { socket?.destroy(); done(r); };
    try {
      socket = connect({ host, port, servername: host, ecdhCurve: GROUP, minVersion: 'TLSv1.3', rejectUnauthorized: false, timeout: timeoutMs }, () => end('yes'));
    } catch { return done('cannot_check'); } // this Node.js does not know the group
    socket.on('timeout', () => end('unreachable'));
    socket.on('error', (e: NodeJS.ErrnoException) => end(UNREACHABLE.has(e.code ?? '') ? 'unreachable' : 'no'));
  });
}

/** Asks for the address without https, without following where it leads. */
export async function plainHttp(host: string, timeoutMs = 6_000): Promise<PlainResult> {
  try {
    const r = await fetch(`http://${host}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if (r.status >= 300 && r.status < 400) return /^https:\/\//i.test(r.headers.get('location') ?? '') ? 'redirects' : 'open';
    return r.status < 300 ? 'open' : 'unknown'; // an error page says nothing about the site itself
  } catch { return 'unknown'; }
}

/** The https addresses of this installation, checked at most once in ten minutes. */
let last: { at: number; key: string; sites: Promise<SiteQuantum[]> } | null = null;
export function ownSites(env: Record<string, string | undefined>, fresh = false): Promise<SiteQuantum[]> {
  const hosts = [...new Set([env.WEB_ORIGIN, env.API_PUBLIC_URL].flatMap((v) => (v ?? '').split(',')).flatMap((v) => {
    try { const u = new URL(v.trim()); return u.protocol === 'https:' ? [u.host] : []; } catch { return []; }
  }))].slice(0, 4);
  const key = hosts.join();
  if (!last || last.key !== key || Date.now() - last.at > (fresh ? 10_000 : 600_000)) {
    last = { at: Date.now(), key, sites: Promise.all(hosts.map(async (host) => {
      const u = new URL(`https://${host}`);
      const [result, plain] = await Promise.all([quantumSafe(u.hostname, Number(u.port || 443)), u.port ? 'unknown' as const : plainHttp(u.hostname)]);
      return { host, result, plain };
    })) };
  }
  return last.sites;
}
