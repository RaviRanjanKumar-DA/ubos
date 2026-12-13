/* Shared by the background worker and the side panel. */
/** The connection address from the UBOS "Browser extension" page: https://<api>/ext/<org>. */
export function parseAddress(raw) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { return null; }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if ((u.protocol !== 'https:' && !local) || u.username || u.password || u.search || u.hash) return null;
  const m = /^(.*)\/ext\/([a-z0-9-]{2,60})\/?$/i.exec(u.pathname);
  if (!m) return null;
  return { origin: u.origin, base: u.origin + m[1], slug: m[2].toLowerCase(), address: `${u.origin}${m[1]}/ext/${m[2].toLowerCase()}` };
}
