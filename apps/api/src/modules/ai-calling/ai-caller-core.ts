import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { inCallingHours, spokenName } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import type { TenantInfo } from '../../common/context';
import { stickyCaller } from '../../common/campaign-access';
import { isSandbox } from '../../common/sandbox-guard';
import { decrypt } from '../../auth/crypto';
import { apiBase } from '../connected/providers';
import { agentBody, bolna } from './bolna';

export type AiCaller = Prisma.AiCallerGetPayload<object>;
export interface Account { key: string; secret: string }

export async function account(tx: Tx): Promise<Account | null> {
  const s = await tx.aiCallSetting.findFirst();
  return s ? { key: decrypt(s.keyEnc), secret: decrypt(s.secretEnc) } : null;
}
/** Two tokens from one secret: the address the provider reports to, and the password for its customer lookup. */
export const tokenFor = (secret: string, use: 'report' | 'lookup') => createHmac('sha256', secret).update(`ai-calls:${use}`).digest('hex');
export function tokenOk(secret: string, use: 'report' | 'lookup', given: string | undefined) {
  const want = Buffer.from(tokenFor(secret, use)), got = Buffer.from(given ?? '');
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The people a caller may be connected to, in the manager's order: active, with a mobile number. */
export async function helpers(tx: Tx, c: Pick<AiCaller, 'handoverIds'>) {
  const users = await tx.user.findMany({ where: { id: { in: c.handoverIds }, isActive: true, mobile: { not: null } }, select: { id: true, name: true, mobile: true } });
  return c.handoverIds.flatMap((id) => { const u = users.find((x) => x.id === id); return u ? [{ id, name: u.name, mobile: u.mobile! }] : []; });
}

/** What the AI is told about one customer. Little on purpose: a caller's number can be faked, so no dues, orders or notes. */
export async function callFacts(tx: Tx, c: AiCaller, lead: { customerId: string; ownerId: string | null } | null, name: string | null) {
  const people = await helpers(tx, c);
  const own = lead ? [await stickyCaller(tx, c.workspaceId, { id: lead.customerId }), lead.ownerId].flatMap((id) => people.filter((p) => p.id === id))[0] : undefined;
  return { customer_name: spokenName(name), own_person: (own ?? people[0])?.name ?? '', people_available: people.length && inCallingHours(c.helpFrom, c.helpTo) ? 'yes' : 'no' };
}

/**
 * Brings the provider's two agents in step with an AI caller. Nothing is sent when nothing changed, so this can also
 * run from the timer (a helper's number changed, a helper left). An error is kept on the AI caller for the page.
 */
export async function syncCaller(db: DbService, t: TenantInfo, id: string): Promise<string | null> {
  const job = await db.tenant(async (tx) => ({ c: await tx.aiCaller.findUniqueOrThrow({ where: { id } }), a: await account(tx) })).then(async (j) => ({ ...j, people: await db.tenant((tx) => helpers(tx, j.c)) }));
  const { c, a, people } = job;
  if (!a || c.isArchived) return null;
  // A sandbox must not touch the real account (or take over its number): its AI callers only look ready, calls are held.
  if (await isSandbox(db.platform, t.id)) {
    await db.tenant((tx) => tx.aiCaller.update({ where: { id }, data: { providerInId: null, providerOutId: 'sandbox', syncError: null } }));
    return null;
  }
  const links = { webhook: `${apiBase()}/public/ai-calls/${t.slug}/report/${tokenFor(a.secret, 'report')}`, lookup: `${apiBase()}/public/ai-calls/${t.slug}/customer`, lookupToken: tokenFor(a.secret, 'lookup') };
  const setup = { ...c, handover: people.map((p) => ({ name: p.name, mobile: p.mobile })) };
  const bodies = { in: agentBody({ ...setup, isActive: c.isActive && c.answersCalls }, t.name, 'in', links), out: agentBody(setup, t.name, 'out', links) };
  const hash = createHash('sha256').update(JSON.stringify([bodies, c.answersCalls, c.phoneNumberId, a.key])).digest('hex');
  if (hash === c.syncHash && !c.syncError) return null;
  let error: string | null = null;
  const ids = { providerInId: c.providerInId, providerOutId: c.providerOutId };
  try {
    ids.providerOutId = await bolna.saveAgent(a.key, c.providerOutId, bodies.out);
    // The answering agent is kept (switched off, it says that the team calls back) once a number points to it.
    if (c.answersCalls || c.providerInId) {
      ids.providerInId = await bolna.saveAgent(a.key, c.providerInId, bodies.in);
      if (c.answersCalls && c.phoneNumberId) await bolna.answerWith(a.key, ids.providerInId, c.phoneNumberId);
    }
  } catch (e) { error = (e instanceof Error ? e.message : String(e)).slice(0, 300); }
  await db.tenant((tx) => tx.aiCaller.update({ where: { id }, data: { ...ids, syncError: error, ...(error ? {} : { syncedAt: new Date(), syncHash: hash }) } }));
  return error;
}
