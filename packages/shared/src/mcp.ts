// Connect AI assistants (6.8): UBOS as an MCP server for Claude, ChatGPT and other MCP clients, with OAuth sign-in.
// Pure helpers shared by API, web and tests.

export const MCP_SCOPES = {
  'ubos.read': 'Read leads, customers, tasks and tickets you can see in UBOS',
  'ubos.write': 'Add leads, notes, follow-ups and tasks, and move leads between stages, as you',
} as const;
export type McpScope = keyof typeof MCP_SCOPES;

/** Protocol revisions served: the modern stateless one, and the earlier ones that start with `initialize`. */
export const MCP_MODERN_VERSIONS = ['2026-07-28'] as const;
export const MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

export function parseScopes(raw: string | null | undefined): McpScope[] | null {
  const parts = (raw ?? '').split(/\s+/).filter(Boolean);
  if (!parts.length) return ['ubos.read'];
  const out = new Set<McpScope>();
  for (const p of parts) {
    if (p === 'offline_access') continue;
    if (!(p in MCP_SCOPES)) return null;
    out.add(p as McpScope);
  }
  if (out.has('ubos.write')) out.add('ubos.read');
  return [...out];
}

/**
 * Where an assistant may send the sign-in result: an https address, or a loopback address on this computer (desktop
 * apps). No fragments, no credentials, no custom schemes.
 */
export function validRedirectUri(raw: string): boolean {
  if (raw.length > 500) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return !!u.hostname;
  if (u.protocol === 'http:') return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  return false;
}

/** `=?base64?…?=` header values (Mcp-Name, Mcp-Param-*) are decoded before comparing with the body. */
export function decodeMcpHeader(v: string): string | null {
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v);
  if (!m) return v;
  try { return Buffer.from(m[1], 'base64').toString('utf8'); } catch { return null; }
}

/** An https URL used as a client id (Client ID Metadata Document). */
export function isMetadataClientId(id: string): boolean {
  try { const u = new URL(id); return u.protocol === 'https:' && u.pathname.length > 1 && !u.hash && !u.username && !u.password; } catch { return false; }
}
