import type { PrismaClient } from '@ubos/database';

/**
 * Slice 7.3: a sandbox must never email real customers. Mail from a sandbox goes out only to its own team
 * (active users of the sandbox); everything else is kept in SandboxOutbox for people to read on the Sandbox page.
 */
interface Info { at: number; sandbox: boolean; team: Set<string> }
const cache = new Map<string, Info>();
const TTL = 60_000;

async function info(platform: PrismaClient, tenantId: string): Promise<Info> {
  const hit = cache.get(tenantId);
  // An organization never stops or starts being a sandbox, so "not a sandbox" can stay cached for long.
  if (hit && (!hit.sandbox || Date.now() - hit.at < TTL)) return hit;
  const t = await platform.tenant.findUnique({ where: { id: tenantId }, select: { sandboxOfId: true } });
  const team = t?.sandboxOfId
    ? new Set((await platform.user.findMany({ where: { tenantId, isActive: true }, select: { email: true } })).map((u) => u.email.toLowerCase()))
    : new Set<string>();
  const out = { at: Date.now(), sandbox: !!t?.sandboxOfId, team };
  cache.set(tenantId, out);
  return out;
}

/** True when the mail was kept back (sandbox, recipient outside the team). */
export async function holdSandboxMail(platform: PrismaClient, tenantId: string | undefined, to: string, subject: string, text: string) {
  if (!tenantId) return false;
  const i = await info(platform, tenantId);
  if (!i.sandbox) return false;
  const all = to.split(',').map((x) => (x.match(/<([^>]+)>/)?.[1] ?? x).trim().toLowerCase()).filter(Boolean);
  if (all.length && all.every((a) => i.team.has(a))) return false;
  await platform.sandboxOutbox.create({ data: { tenantId, channel: 'email', to: to.slice(0, 500), subject: subject.slice(0, 500), body: text.slice(0, 20_000) } });
  return true;
}

/** True when this organization is a sandbox: the call is not placed, it is kept in the outbox to read. */
export async function holdSandboxCall(platform: PrismaClient, tenantId: string, to: string, text: string) {
  if (!(await info(platform, tenantId)).sandbox) return false;
  await platform.sandboxOutbox.create({ data: { tenantId, channel: 'call', to: to.slice(0, 500), subject: 'AI voice call', body: text.slice(0, 20_000) } });
  return true;
}

/** Whether this organization is a sandbox (cached). */
export async function isSandbox(platform: PrismaClient, tenantId: string) { return (await info(platform, tenantId)).sandbox; }

/** Forget cached team lists (after users change in a sandbox, or a sandbox is removed). */
export function forgetSandbox(tenantId?: string) { if (tenantId) cache.delete(tenantId); else cache.clear(); }
