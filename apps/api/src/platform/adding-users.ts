import type { Prisma, PrismaClient } from '@ubos/database';
import { addingLines, isBillingCycle, offeredModes, type AddUserMode, type BillingCycle, type CycleDiscounts } from '@ubos/shared';
import { BadRequestException } from '../http/exceptions';
import { tenantMonthlyPaise } from './tenant-modules.controller';

type PTx = Prisma.TransactionClient | PrismaClient;

/** What a user of this plan costs the organization per month now, or null when the plan is not on the price list. */
export async function planMonthlyPaise(p: PTx, tenantId: string, planCode: string): Promise<number | null> {
  const product = await p.platformProduct.findFirst({ where: { planCode, kind: 'licence', isActive: true }, orderBy: { position: 'asc' }, select: { priceMonthlyPaise: true } });
  return product?.priceMonthlyPaise ? (await tenantMonthlyPaise(p, tenantId, product.priceMonthlyPaise)).monthlyPaise : null;
}

/** The licence that is running now, or null (trial, ended or none): then an order simply buys a whole period. */
export async function runningLicence(p: PTx, tenantId: string | null, now: Date) {
  if (!tenantId) return null;
  const sub = await p.subscription.findFirst({ where: { tenantId }, include: { plan: { select: { code: true } } }, orderBy: { currentPeriodEnd: 'desc' } });
  return sub && sub.status === 'active' && sub.currentPeriodEnd > now ? sub : null;
}

export async function offeredAddModes(p: PTx) {
  return offeredModes((await p.platformSetting.findUnique({ where: { id: 'default' }, select: { addUsersMode: true } }))?.addUsersMode);
}

/** Prices users added to a running licence, the way the customer chose and the owner allows. */
export async function priceAdding(p: PTx, sub: NonNullable<Awaited<ReturnType<typeof runningLicence>>>, i: { wanted?: AddUserMode; cycle: BillingCycle; add: number; planCode: string; monthlyPaise: number; discounts: CycleDiscounts; now: Date }) {
  const modes = await offeredAddModes(p);
  if (i.wanted && !modes.includes(i.wanted)) throw new BadRequestException({ code: 'ADD_MODE_OFF', message: 'This way of adding users is not offered' });
  const mode = i.wanted ?? modes[0];
  const period: BillingCycle = isBillingCycle(sub.period) ? sub.period : 'monthly';
  const oldMonthlyPaise = sub.plan.code === i.planCode ? null : await planMonthlyPaise(p, sub.tenantId, sub.plan.code);
  const lines = addingLines({ mode, cycle: i.cycle, period, licences: sub.licences, add: i.add, end: sub.currentPeriodEnd, now: i.now, monthlyPaise: i.monthlyPaise, oldMonthlyPaise, discounts: i.discounts });
  return { mode, modes, cycle: mode === 'extend' ? i.cycle : period, licences: sub.licences, endsAt: sub.currentPeriodEnd, lines };
}
