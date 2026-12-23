import { numberKey } from '@ubos/shared';
import type { Prisma, PrismaClient, Tx } from '@ubos/database';

/** The report of a click-to-call arrives after the call: a request older than this is not the same call. */
const MATCH_HOURS = 3;
const KEEP_DAYS = 30;

/** Remembers a click-to-call request, so the provider's call report is put on the right lead and person. */
export function rememberCloudDial(tx: Tx, d: { tenantId: string; provider: string; ref: string | null; agent: string; customer: string; userId: string; leadId: string }) {
  const { agent, ...row } = d;
  return tx.cloudDial.create({ data: { ...row, agentKey: numberKey(agent) ?? agent, customerKey: numberKey(d.customer) ?? d.customer } });
}

/**
 * The request a call report belongs to: by the provider's id, else the latest recent request between two of the
 * report's numbers. With the platform connection this looks across organizations, so when the numbers fit requests of
 * more than one organization, none is chosen: a call must never land in the wrong company.
 */
export async function findCloudDial(p: Tx | PrismaClient, provider: string, n: { ref: string | null; numbers: string[] }) {
  if (n.ref) {
    const hits = await p.cloudDial.findMany({ where: { provider, ref: n.ref }, orderBy: { createdAt: 'desc' }, take: 5 });
    if (hits.length) return oneOrganization(hits);
  }
  const keys = [...new Set(n.numbers.map(numberKey).filter((k): k is string => !!k))];
  if (keys.length < 2) return null;
  const since = new Date(Date.now() - MATCH_HOURS * 3_600_000);
  const where: Prisma.CloudDialWhereInput = { provider, createdAt: { gte: since }, customerKey: { in: keys }, agentKey: { in: keys }, ...(n.ref ? { ref: null } : {}) };
  return oneOrganization(await p.cloudDial.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 }));
}
const oneOrganization = <T extends { tenantId: string }>(hits: T[]) => (hits.length && hits.every((h) => h.tenantId === hits[0].tenantId) ? hits[0] : null);

/** They are only needed until the report arrives. Runs with the recording clean-up. */
export const forgetCloudDials = (tx: Tx) => tx.cloudDial.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } });
