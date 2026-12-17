import { BadRequestException } from '../../http/exceptions';
import { randomInt } from 'crypto';
import { z } from 'zod';
import { AB_KEYS, AB_LIMITS, checkWeights, pickWinner, validateEmailBlocks, validateLandingBlocks } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';

/** Uniform [0,1) from the OS random source: who lands in which version must not be guessable. */
export const cryptoRand = () => randomInt(0, 2 ** 47) / 2 ** 47;

const EmailVariant = z.object({
  key: z.enum(['B', 'C', 'D']),
  subject: z.string().trim().min(2).max(200),
  preheader: z.string().trim().max(200).nullable().optional(),
  blocks: z.array(z.record(z.string(), z.unknown())).max(60).nullable().optional(), // null = same email as version A
}).strict();
export const EmailAb = z.object({
  abVariants: z.array(EmailVariant).max(3).nullable().optional(),
  abTestPct: z.number().int().min(AB_LIMITS.minPct).max(AB_LIMITS.maxPct).optional(),
  abMetric: z.enum(['open', 'click']).optional(),
  abWaitHours: z.number().int().min(AB_LIMITS.minWaitHours).max(AB_LIMITS.maxWaitHours).optional(),
});
export type EmailVariantT = { key: string; subject: string; preheader: string | null; blocks: unknown[] | null };

/** Versions B..D in order, each with checked blocks; throws a readable error. Empty list = no test. */
export function cleanEmailVariants(v: z.infer<typeof EmailVariant>[] | null | undefined): EmailVariantT[] | null {
  if (!v || !v.length) return null;
  const keys = v.map((x) => x.key);
  if (keys.join('') !== AB_KEYS.slice(1, v.length + 1).join('')) throw new BadRequestException({ code: 'AB_KEYS', message: 'Versions must be B, C and D in order' });
  return v.map((x) => {
    let blocks: unknown[] | null = null;
    if (x.blocks) {
      const r = validateEmailBlocks(x.blocks);
      if (r.error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: `Version ${x.key}: ${r.error}` });
      blocks = r.blocks as unknown[];
    }
    return { key: x.key, subject: x.subject, preheader: x.preheader ?? null, blocks };
  });
}

/** Stored versions (B..D) read back safely; anything malformed is dropped. */
export function emailVariants(json: unknown): EmailVariantT[] {
  if (!Array.isArray(json)) return [];
  return json.filter((x): x is EmailVariantT => !!x && typeof x === 'object' && typeof (x as EmailVariantT).key === 'string' && typeof (x as EmailVariantT).subject === 'string');
}

/** Results per version for the campaign's metric. */
export async function emailAbResults(tx: Tx, c: { id: string; abMetric: string; abVariants: unknown }) {
  const keys = ['A', ...emailVariants(c.abVariants).map((v) => v.key)];
  const [sent, opened, clicked] = await Promise.all([
    tx.emailRecipient.groupBy({ by: ['variant'], where: { campaignId: c.id, status: 'sent', variant: { in: keys } }, _count: true }),
    tx.emailRecipient.groupBy({ by: ['variant'], where: { campaignId: c.id, status: 'sent', variant: { in: keys }, openedAt: { not: null } }, _count: true }),
    tx.emailRecipient.groupBy({ by: ['variant'], where: { campaignId: c.id, status: 'sent', variant: { in: keys }, clickedAt: { not: null } }, _count: true }),
  ]);
  const n = (rows: { variant: string | null; _count: number }[], k: string) => rows.find((r) => r.variant === k)?._count ?? 0;
  const rows = keys.map((k) => ({ key: k, n: n(sent, k), x: n(c.abMetric === 'click' ? clicked : opened, k), opened: n(opened, k), clicked: n(clicked, k) }));
  const w = pickWinner(rows);
  return { ...w, rows };
}

/**
 * Ends the test: picks the winner (or uses the one a person chose), gives the held-back people that version and
 * queues them now. Safe to call twice: only a campaign still "testing" changes.
 */
export async function decideEmailTest(tx: Tx, c: { id: string; abMetric: string; abVariants: unknown; abStatus: string | null }, by: string, chosen?: string) {
  if (c.abStatus !== 'testing') return null;
  const r = await emailAbResults(tx, c);
  const winner = chosen ?? r.winner ?? 'A';
  const claimed = await tx.emailCampaign.updateMany({ where: { id: c.id, abStatus: 'testing' }, data: { abStatus: 'decided', abWinner: winner, abConfidence: r.confidence, abDecidedBy: by } });
  if (!claimed.count) return null;
  const released = await tx.emailRecipient.updateMany({ where: { campaignId: c.id, status: 'held' }, data: { status: 'queued', variant: winner, sendAt: new Date() } });
  return { winner, confidence: r.confidence, released: released.count };
}

// ── Landing pages ──

const LandingVariant = z.object({ key: z.enum(['B', 'C', 'D']), blocks: z.array(z.record(z.string(), z.unknown())).max(40), weight: z.number().int().min(0).max(100) }).strict();
export const LandingAb = z.object({ abVariants: z.array(LandingVariant).max(3).nullable().optional(), abWeightA: z.number().int().min(0).max(100).optional(), heatmapOn: z.boolean().optional() });
export type LandingVariantT = { key: string; blocks: Record<string, unknown>[]; weight: number };

export function landingVariants(json: unknown): LandingVariantT[] {
  if (!Array.isArray(json)) return [];
  return json.filter((x): x is LandingVariantT => !!x && typeof x === 'object' && typeof (x as LandingVariantT).key === 'string' && Array.isArray((x as LandingVariantT).blocks));
}

/** Checks versions B..D (blocks, form in this business line, shares add to 100). */
export async function cleanLandingVariants(tx: Tx, workspaceId: string, v: readonly { key: string; blocks: Record<string, unknown>[]; weight: number }[] | null | undefined, weightA: number): Promise<LandingVariantT[] | null> {
  if (!v || !v.length) return null;
  if (v.map((x) => x.key).join('') !== AB_KEYS.slice(1, v.length + 1).join('')) throw new BadRequestException({ code: 'AB_KEYS', message: 'Versions must be B, C and D in order' });
  const werr = checkWeights([{ key: 'A', weight: weightA }, ...v]);
  if (werr) throw new BadRequestException({ code: 'AB_WEIGHTS', message: werr });
  const out: LandingVariantT[] = [];
  for (const x of v) {
    const r = validateLandingBlocks(x.blocks);
    if (r.error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: `Version ${x.key}: ${r.error}` });
    const form = r.blocks.find((b) => b.type === 'form') as { formSlug: string } | undefined;
    if (form && !(await tx.leadForm.findFirst({ where: { slug: form.formSlug, workspaceId, isArchived: false }, select: { id: true } }))) throw new BadRequestException({ code: 'FORM_NOT_FOUND', message: `Version ${x.key}: that form is not in this business line` });
    if (!form && !r.blocks.some((b) => b.type === 'button')) throw new BadRequestException({ code: 'NO_ACTION', message: `Version ${x.key}: add an enquiry form or a button` });
    out.push({ key: x.key, blocks: r.blocks as unknown as Record<string, unknown>[], weight: x.weight });
  }
  return out;
}

export const asJson = (v: unknown) => v as Prisma.InputJsonValue;

/** JSON with sorted keys, to compare values that went through jsonb (which reorders keys). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
