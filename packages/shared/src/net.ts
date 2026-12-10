// Using UBOS from a phone or laptop on the same Wi-Fi / hotspot as the computer that runs it, whatever address
// that network gives the computer (office, home, mobile hotspot).

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** True for this computer itself or an address that only exists inside a home / office / hotspot network. */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (LOOPBACK.has(h) || h.endsWith('.localhost')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/**
 * Should the API accept a browser page from this origin? Only when it is on a private address and uses one of the
 * web app's ports (from WEB_ORIGIN), so a page opened as http://192.168.1.7:3030 works but nothing on the internet does.
 */
export function isLanOrigin(origin: string, webPorts: Iterable<string>): boolean {
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  return isPrivateHost(u.hostname) && [...webPorts].includes(port);
}

/**
 * The API address the browser should call. A configured "localhost" address means "the computer running UBOS":
 * opened from another device, that is the address the page itself came from, so the host is swapped (port kept).
 * A real domain, or a page opened on this computer, keeps the configured address.
 */
export function apiUrlFor(configured: string, pageHost: string | null | undefined): string {
  if (!pageHost) return configured;
  let u: URL;
  try { u = new URL(configured); } catch { return configured; }
  if (!LOOPBACK.has(u.hostname) || LOOPBACK.has(pageHost) || !isPrivateHost(pageHost)) return configured;
  u.hostname = pageHost;
  return u.toString().replace(/\/$/, '');
}
