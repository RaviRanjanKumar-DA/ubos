import { randomInt } from 'node:crypto';
import type { Prisma, Tx } from '@ubos/database';
import { AFFILIATE, newRefCode, withRef } from '@ubos/shared';
import { decrypt } from '../../auth/crypto';
import { pagesBase } from '../../common/addresses';

export type PartnerRow = Prisma.PartnerGetPayload<object>;
export const PROGRAM_OFF = { isEnabled: false, selfJoin: false, review: true, commissionPct: 10, commissionFlatPaise: 0, linkDays: 30, terms: null as string | null, allEvents: true, targets: [] as Prisma.JsonValue };
export const program = async (tx: Tx) => (await tx.affiliateSetting.findFirst()) ?? PROGRAM_OFF;

/** The partner's link code, made the first time it is needed. */
export async function ensureRefCode(tx: Tx, p: { id: string; refCode: string | null }): Promise<string> {
  if (p.refCode) return p.refCode;
  let code: string;
  do { code = newRefCode(() => randomInt(1_000_000) / 1_000_000); } while (await tx.partner.findFirst({ where: { refCode: code }, select: { id: true } }));
  await tx.partner.updateMany({ where: { id: p.id, refCode: null }, data: { refCode: code } });
  return (await tx.partner.findUniqueOrThrow({ where: { id: p.id }, select: { refCode: true } })).refCode!;
}

export interface SharePage { target: string; type: 'event' | 'page' | 'form' | 'gallery' | 'checkout'; title: string; url: string; pricePaise: number | null; startsAt: Date | null }

/** Public pages that are open now, per kind. `workspaceIds` empty = every business line. */
export async function sharePages(tx: Tx, org: string, workspaceIds: string[]): Promise<SharePage[]> {
  const ws = workspaceIds.length ? { workspaceId: { in: workspaceIds } } : {};
  const base = (kind: string, slug: string) => `${pagesBase()}/${kind}/${org}/${slug}`;
  const [events, pages, forms, galleries, checkouts] = await Promise.all([
    tx.event.findMany({ where: { ...ws, status: 'published', isArchived: false, startsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' }, take: 100, select: { id: true, title: true, slug: true, pricePaise: true, startsAt: true } }),
    tx.landingPage.findMany({ where: { ...ws, isPublished: true, isArchived: false }, orderBy: { title: 'asc' }, take: 200, select: { id: true, title: true, slug: true } }),
    tx.leadForm.findMany({ where: { ...ws, isActive: true, isArchived: false }, orderBy: { title: 'asc' }, take: 200, select: { id: true, title: true, slug: true } }),
    tx.workspaceGallery.findMany({ where: { ...ws, isActive: true }, orderBy: { title: 'asc' }, select: { id: true, title: true, slug: true } }),
    tx.checkoutPage.findMany({ where: { ...ws, isOpen: true, isArchived: false }, orderBy: { title: 'asc' }, take: 200, select: { id: true, title: true, slug: true, pricePaise: true } }),
  ]);
  return [
    ...events.map((e) => ({ target: `event:${e.id}`, type: 'event' as const, title: e.title, url: base('e', e.slug), pricePaise: e.pricePaise, startsAt: e.startsAt })),
    ...pages.map((p) => ({ target: `page:${p.id}`, type: 'page' as const, title: p.title, url: base('lp', p.slug), pricePaise: null, startsAt: null })),
    ...forms.map((f) => ({ target: `form:${f.id}`, type: 'form' as const, title: f.title, url: base('f', f.slug), pricePaise: null, startsAt: null })),
    ...galleries.map((g) => ({ target: `gallery:${g.id}`, type: 'gallery' as const, title: g.title, url: base('g', g.slug), pricePaise: null, startsAt: null })),
    ...checkouts.map((c) => ({ target: `checkout:${c.id}`, type: 'checkout' as const, title: c.title, url: base('pay', c.slug), pricePaise: c.pricePaise, startsAt: null })),
  ];
}

/** What a partner sees about sharing: their links, visits of the last 30 days, and where they want to be paid. */
export async function sharingView(tx: Tx, org: string, p: PartnerRow) {
  const s = await program(tx);
  if (!s.isEnabled) return { on: false as const };
  const ref = await ensureRefCode(tx, p);
  const chosen = new Set(s.targets as string[]);
  const visits = await tx.affiliateVisit.aggregate({ where: { partnerId: p.id, day: { gte: new Date(Date.now() - AFFILIATE.daysShown * 86_400_000) } }, _sum: { visits: true } });
  return {
    on: true as const, linkDays: s.linkDays, visits: visits._sum.visits ?? 0, payTo: p.payToEnc ? decrypt(p.payToEnc) : null,
    links: (await sharePages(tx, org, p.workspaceIds)).filter((x) => (x.type === 'event' ? s.allEvents : chosen.has(x.target))).map(({ target: _t, ...x }) => ({ ...x, url: withRef(x.url, ref) })),
  };
}

/** Totals and the latest commissions of one partner, for the customer portal. */
export async function earningsView(tx: Tx, partnerId: string) {
  const [sums, rows, leads] = await Promise.all([
    tx.partnerCommission.groupBy({ by: ['status'], where: { partnerId }, _sum: { amountPaise: true } }),
    tx.partnerCommission.findMany({ where: { partnerId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    tx.lead.count({ where: { partnerId, deletedAt: null } }),
  ]);
  const sum = (s: string) => sums.find((x) => x.status === s)?._sum.amountPaise ?? 0;
  const names = new Map((await tx.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId) } }, select: { id: true, customer: { select: { name: true } } } })).map((l) => [l.id, l.customer.name]));
  return {
    leads, pendingPaise: sum('pending'), approvedPaise: sum('approved'), paidPaise: sum('paid'),
    // Only the first name: the affiliate is another customer, not staff.
    commissions: rows.map((r) => ({ id: r.id, who: (names.get(r.leadId) ?? '').split(' ')[0], what: r.kind === 'ticket' ? r.note : null, amountPaise: r.amountPaise, status: r.status, createdAt: r.createdAt, paidRef: r.status === 'paid' ? r.paidRef : null })),
  };
}
