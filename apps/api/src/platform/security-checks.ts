/**
 * What the owner's Security page says about this server. Pure: facts in, a list of checks out, so it is unit tested.
 * `ok` = done, `todo` = the owner should act, `info` = could not be found out or is not urgent.
 */
export type CheckState = 'ok' | 'todo' | 'info';
export interface SecurityCheck { key: string; state: CheckState; title: string; detail: string }

/** Whether a site agrees on the quantum-safe key exchange (X25519MLKEM768) when a visitor offers it. */
export type QuantumResult = 'yes' | 'no' | 'unreachable' | 'cannot_check';
/** What an address typed without https gives: sent on to https, answered as it is, or not found out. */
export type PlainResult = 'redirects' | 'open' | 'unknown';
export interface SiteQuantum { host: string; result: QuantumResult; plain?: PlainResult }

export interface SecurityFacts {
  env: Record<string, string | undefined>;
  console: { total: number; without2fa: number };
  keys: { old: number };
  sites: SiteQuantum[];
}

export function securityChecks({ env, console: staff, keys, sites }: SecurityFacts): SecurityCheck[] {
  const out: SecurityCheck[] = [];
  const add = (key: string, state: CheckState, title: string, detail: string) => out.push({ key, state, title, detail });

  add('console_2fa', staff.without2fa ? 'todo' : 'ok', 'Two-factor sign-in for this console',
    staff.without2fa
      ? `${staff.without2fa} of ${staff.total} console sign-ins have only a password. This console opens every organization, so turn on two-factor in My profile.`
      : 'Every console sign-in needs the authenticator code too.');
  const dev = env.APP_ENV === 'development' || env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  add('dev_mode', dev ? 'todo' : 'ok', 'Server mode', dev ? 'Development mode is on, which switches several protections off. Remove APP_ENV=development from the server settings.' : 'Development shortcuts are off.');
  const https = env.COOKIE_SECURE === 'true';
  add('https_cookies', https ? 'ok' : 'todo', 'Sign-ins only over https', https ? 'Sign-in cookies never travel over an unencrypted connection.' : 'Set COOKIE_SECURE=true in the server settings.');
  const proxy = env.TRUST_PROXY;
  add('visitor_address', proxy && proxy !== 'true' ? 'ok' : 'todo', 'Visitor addresses',
    proxy === 'true' ? 'TRUST_PROXY=true lets a visitor fake their address. Use the number of proxies or their address.'
      : proxy ? 'Limits and allowed networks use the visitor’s real address.' : 'Set TRUST_PROXY, or limits and allowed networks see the proxy and not the visitor.');
  add('data_key', keys.old ? 'info' : 'ok', 'Saved secrets and files', keys.old
    ? 'Encrypted with AES-256. An old key is still kept: finish the change under Settings, Encryption key.'
    : 'Encrypted with AES-256, which quantum computers are not known to break.');
  for (const s of sites) {
    const plain = s.plain ?? 'unknown';
    add(`plain:${s.host}`, plain === 'redirects' ? 'ok' : plain === 'open' ? 'todo' : 'info', `http://${s.host} leads to https`, {
      redirects: 'A visitor who types the address without https is moved to the safe connection.',
      open: 'The address also answers without https, so a first visit can be read or changed on the way. In cPanel open Domains and switch on Force HTTPS Redirect for it.',
      unknown: 'UBOS could not reach this address without https to check. Try it once in a browser.',
    }[plain]);
    add(`quantum:${s.host}`, s.result === 'yes' ? 'ok' : s.result === 'no' ? 'todo' : 'info', `Quantum-safe connection to ${s.host}`, {
      yes: 'Browsers and phones that support it get quantum-safe encryption here, so traffic recorded today cannot be opened later.',
      no: 'The web server does not offer it yet. Ask the hosting company to update LiteSpeed to 6.4 or newer and switch on post-quantum key exchange.',
      unreachable: 'UBOS could not reach its own address to check. Try again later.',
      cannot_check: 'This server’s Node.js is too old to check. It needs OpenSSL 3.5.',
    }[s.result]);
  }
  return out;
}
