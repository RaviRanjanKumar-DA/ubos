import { z } from 'zod';
import { creditedByItem, LOYALTY, pointsBalance, spreadOverLines, usablePoints, type LoyaltyRules, type PermissionKey } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { CreditNotesController } from './credit-notes.controller';
import { give, lockedBalance, pointsOf, take } from './loyalty';

const VIEW = 'finance.invoice.view', MANAGE = 'finance.invoice.manage', ISSUE = 'finance.invoice.issue';
const Settings = z.object({
  enabled: z.boolean(),
  earnPer100: z.number().int().min(1).max(LOYALTY.maxPer100),
  valuePaise: z.number().int().min(5).max(LOYALTY.maxValuePaise).multipleOf(5),
  minRedeem: z.number().int().min(1).max(100_000),
  maxPct: z.number().int().min(1).max(100),
  expiryMonths: z.number().int().min(1).max(LOYALTY.maxMonths).nullable(),
}).strict().refine((v) => v.earnPer100 * v.valuePaise <= 5000, { message: 'That gives back more than half of every payment', path: ['earnPer100'] });
const Redeem = z.object({ points: z.number().int().min(1).max(LOYALTY.maxPoints) }).strict();
const Adjust = z.object({ points: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Enter the points'), reason: z.string().trim().min(3).max(200) }).strict();
const ListQ = z.object({ q: z.string().trim().max(80).optional() });
const DEFAULTS = { enabled: false, startedAt: null, earnPer100: 1, valuePaise: 100, minRedeem: 50, maxPct: 20, expiryMonths: 12 };

/** Loyalty points (8.6): rules, each customer's points, and using them on an invoice (as a credit note without GST). */
export class LoyaltyController {
  constructor(private db: DbService, private notes: CreditNotesController) {}

  private async rules(tx: Tx) {
    const s = await tx.loyaltySetting.findUnique({ where: { tenantId: tenantId() }, select: { enabled: true, startedAt: true, earnPer100: true, valuePaise: true, minRedeem: true, maxPct: true, expiryMonths: true } });
    return s ?? DEFAULTS;
  }

  /** Only customers whose work this person can see. */
  private async customers(tx: Tx, perm: PermissionKey): Promise<Prisma.CustomerWhereInput> {
    return { mergedIntoId: null, leads: { some: await scopeFilter(tx, perm) } };
  }

  private async customer(tx: Tx, id: string, perm: PermissionKey) {
    const c = await tx.customer.findFirst({ where: { AND: [{ id }, await this.customers(tx, perm)] }, select: { id: true, name: true, erasedAt: true } });
    if (!c) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    return c;
  }

  overview(q: unknown) {
    const { q: text } = parse(ListQ, q);
    return this.db.tenant(async (tx) => {
      const now = new Date(), since = new Date(now.getTime() - 30 * 86_400_000);
      const customer = await this.customers(tx, VIEW);
      const usable: Prisma.LoyaltyEntryWhereInput = { customer, left: { not: 0 }, OR: [{ left: { lt: 0 } }, { expiresAt: null }, { expiresAt: { gt: now } }] };
      const found = text ? { OR: [{ name: { contains: text, mode: 'insensitive' as const } }, { code: { contains: text, mode: 'insensitive' as const } }, { mobile: { contains: text } }] } : {};
      const [rules, all, given, used, top] = await Promise.all([
        this.rules(tx),
        tx.loyaltyEntry.aggregate({ where: usable, _sum: { left: true } }),
        tx.loyaltyEntry.aggregate({ where: { customer, kind: { in: ['earn', 'reverse', 'refund'] }, createdAt: { gte: since } }, _sum: { points: true } }),
        tx.loyaltyEntry.aggregate({ where: { customer, kind: { in: ['redeem', 'return'] }, createdAt: { gte: since } }, _sum: { points: true } }),
        tx.loyaltyEntry.groupBy({ by: ['customerId'], where: { AND: [usable, { customer: found }] }, _sum: { left: true }, orderBy: { _sum: { left: 'desc' } }, take: 100 }),
      ]);
      const who = await tx.customer.findMany({ where: { id: { in: top.map((r) => r.customerId) } }, select: { id: true, name: true, code: true } });
      const balance = all._sum.left ?? 0;
      return {
        settings: rules, canEdit: auth().permissions['finance.settings'] === 'ORGANIZATION',
        stats: { balance, worthPaise: Math.max(0, balance) * rules.valuePaise, given30: given._sum.points ?? 0, used30: -(used._sum.points ?? 0) },
        customers: top.map((r) => ({ ...who.find((c) => c.id === r.customerId)!, points: r._sum.left ?? 0 })),
      };
    });
  }

  save(body: unknown) {
    const input = parse(Settings, body);
    return this.db.tenant(async (tx) => {
      const before = await this.rules(tx);
      // Payments received before points were (last) switched on never earn.
      const startedAt = input.enabled ? (before.enabled ? before.startedAt : new Date()) : before.startedAt;
      const data = { ...input, startedAt, updatedById: auth().userId };
      await tx.loyaltySetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...data }, update: data });
      await this.db.audit(tx, { entity: 'loyalty', entityId: tenantId(), action: 'loyalty.settings_changed', oldValue: before, newValue: input });
      return this.rules(tx);
    });
  }

  ofCustomer(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.customer(tx, id, VIEW);
      const { enabled, valuePaise } = await this.rules(tx);
      return { enabled, valuePaise, canAdjust: !!auth().permissions[ISSUE] && !c.erasedAt, ...(await pointsOf(tx, c.id)) };
    });
  }

  adjust(id: string, body: unknown) {
    const { points, reason } = parse(Adjust, body);
    return this.db.tenant(async (tx) => {
      const c = await this.customer(tx, id, ISSUE);
      if (c.erasedAt) throw new BadRequestException({ code: 'ERASED', message: 'This customer\'s data was erased' });
      if (!(await this.rules(tx)).enabled) throw new BadRequestException({ code: 'LOYALTY_OFF', message: 'Loyalty points are switched off' });
      const balance = await lockedBalance(tx, c.id);
      if (points < 0 && -points > Math.max(0, balance)) throw new BadRequestException({ code: 'NOT_ENOUGH', message: `Only ${Math.max(0, balance)} points are there` });
      const source = { tenantId: tenantId(), customerId: c.id, kind: 'adjust' as const, points: Math.abs(points), note: reason };
      await (points > 0 ? give : take)(tx, source);
      await this.db.audit(tx, { entity: 'customer', entityId: c.id, action: 'loyalty.adjusted', oldValue: { points: balance }, newValue: { points: balance + points, reason } });
      return { balance: balance + points };
    });
  }

  /** How many of the customer's points this invoice can take. */
  private async usable(tx: Tx, invoiceId: string, rules: LoyaltyRules, balance: number) {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: { orderBy: { position: 'asc' } }, creditNotes: { where: { status: 'issued', kind: 'credit' }, include: { items: true } } } });
    const done = creditedByItem(inv.creditNotes.flatMap((n) => n.items));
    const lines = inv.items.map((i) => ({ id: i.id, leftPaise: i.taxablePaise - (done.get(i.id)?.taxablePaise ?? 0) }));
    const usedPaise = inv.creditNotes.filter((n) => n.reason === 'points').reduce((s, n) => s + n.totalPaise, 0);
    const leftPaise = Math.min(inv.totalPaise - inv.creditedPaise, lines.reduce((s, l) => s + Math.max(0, l.leftPaise), 0));
    const points = inv.status === 'issued' ? usablePoints(rules, { balance, duePaise: inv.duePaise, totalPaise: inv.totalPaise, usedPaise, leftPaise }) : 0;
    return { points, lines };
  }

  private async invoice(tx: Tx, id: string, perm: PermissionKey) {
    const inv = await tx.invoice.findFirst({ where: { AND: [{ id }, { lead: await scopeFilter(tx, perm) }] }, select: { id: true, number: true, customerId: true, workspaceId: true } });
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
    return inv;
  }

  onInvoice(id: string) {
    return this.db.tenant(async (tx) => {
      const inv = await this.invoice(tx, id, VIEW);
      const rules = await this.rules(tx);
      if (!rules.enabled) return { enabled: false };
      const balance = pointsBalance(await tx.loyaltyEntry.findMany({ where: { customerId: inv.customerId, left: { not: 0 } }, select: { id: true, left: true, expiresAt: true } }), new Date());
      const { points } = await this.usable(tx, id, rules, balance);
      return { enabled: true, balance, usable: points, valuePaise: rules.valuePaise, minRedeem: rules.minRedeem, maxPct: rules.maxPct, canUse: !!auth().permissions[MANAGE] };
    });
  }

  /** Uses points on an issued invoice. The price drops after the sale, so it is a credit note without GST; cancelling that note gives the points back. */
  redeem(id: string, body: unknown) {
    const { points } = parse(Redeem, body);
    return this.db.tenant(async (tx) => {
      const inv = await this.invoice(tx, id, MANAGE);
      const rules = await this.rules(tx);
      if (!rules.enabled) throw new BadRequestException({ code: 'LOYALTY_OFF', message: 'Loyalty points are switched off' });
      await this.notes.lock(tx, id); // the invoice first, then the points: the same order as payments
      const balance = await lockedBalance(tx, inv.customerId);
      const { points: most, lines } = await this.usable(tx, id, rules, balance);
      if (points > most) throw new BadRequestException({ code: 'TOO_MANY_POINTS', message: most ? `At most ${most} points can be used on this invoice` : 'Points cannot be used on this invoice' });
      if (points < rules.minRedeem) throw new BadRequestException({ code: 'TOO_FEW_POINTS', message: `Use at least ${rules.minRedeem} points at once` });
      const valuePaise = points * rules.valuePaise;
      if (valuePaise % 100) throw new BadRequestException({ code: 'WHOLE_RUPEES', message: 'The value of the points must be whole rupees' });
      const n = await this.notes.issue(tx, id, { kind: 'credit', reason: 'points', note: `${points} loyalty points used`, withGst: false, lines: spreadOverLines(lines, valuePaise) }, MANAGE);
      await take(tx, { tenantId: tenantId(), customerId: inv.customerId, kind: 'redeem', points, sourceId: n.id, invoiceId: id, valuePaise });
      await this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'customer', entityId: inv.customerId, action: 'loyalty.redeemed', newValue: { points, valuePaise, invoice: inv.number, creditNote: n.number } });
      return { ...n, points, balance: balance - points };
    });
  }
}

/** Routes of LoyaltyController (Express). */
export const LoyaltyRoutes = controller({ prefix: 'api/v1', feature: 'svc.invoices', create: (get) => new LoyaltyController(get(DbService), new CreditNotesController(get(DbService))) }, (r, c) => {
  r.get('loyalty', { perm: VIEW }, (req) => c.overview(query(req)));
  r.put('loyalty', { perm: 'finance.settings', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.get('customers/:id/loyalty', { perm: VIEW }, (req) => c.ofCustomer(param(req, 'id')));
  r.post('customers/:id/loyalty/adjust', { perm: ISSUE, status: 200 }, (req) => c.adjust(param(req, 'id'), req.body));
  r.get('invoices/:id/loyalty', { perm: VIEW }, (req) => c.onInvoice(param(req, 'id')));
  r.post('invoices/:id/loyalty', { perm: MANAGE }, (req) => c.redeem(param(req, 'id'), req.body));
});
