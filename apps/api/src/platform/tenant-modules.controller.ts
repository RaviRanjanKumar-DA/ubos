import { NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma, PrismaClient, Tx } from '@ubos/database';
import {
  cleanModulePrices, cleanModuleTiers, LICENCE_MODULE_KEYS, LICENCE_MODULES, MAX_MODULE_PRICE_PAISE, MAX_MODULE_TIER_PCT, MODULE_FEATURES, moduleEntitlements, moduleQuote,
  modulesOn, normaliseModules, SERVICE_MODULE, servicesOff, type FeatureKey, type ModulePrices, type ModuleTier,
} from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { PlatformGuard } from './console-guard';
import { controller, param } from '../http/router';

type PTx = Prisma.TransactionClient | PrismaClient;
const Id = z.string().uuid();
const ModuleKey = z.enum(LICENCE_MODULE_KEYS as [string, ...string[]]);
const Tier = z.object({ minModules: z.number().int().min(2).max(LICENCE_MODULE_KEYS.length), discountPct: z.number().int().min(1).max(MAX_MODULE_TIER_PCT) });
const PricesBody = z.object({
  prices: z.partialRecord(ModuleKey, z.number().int().min(0).max(MAX_MODULE_PRICE_PAISE)),
  tiers: z.array(Tier).max(LICENCE_MODULE_KEYS.length).optional(),
});
const ServiceKey = z.enum([...SERVICE_MODULE.keys()] as [string, ...string[]]);
// modules null = the plan's modules. servicesOff = services switched off inside modules that are on.
// Both left out / empty = go back to exactly what the plan includes.
const ModulesBody = z.object({
  modules: z.array(ModuleKey).max(LICENCE_MODULE_KEYS.length).nullable(),
  servicesOff: z.array(ServiceKey).max(SERVICE_MODULE.size).optional(),
  servicesOn: z.array(ServiceKey).max(SERVICE_MODULE.size).optional(), // opt-in services switched on
});

export async function modulePriceList(p: PTx): Promise<{ prices: ModulePrices; tiers: ModuleTier[] }> {
  const s = await p.platformSetting.findUnique({ where: { id: 'default' }, select: { modulePrices: true, moduleTiers: true } });
  return { prices: cleanModulePrices(s?.modulePrices), tiers: cleanModuleTiers(s?.moduleTiers) };
}

/**
 * A customer's modules as the platform connection sees them (no RLS, so the organization is named explicitly):
 * the plan's features with the owner's per-organization switches on top, the same way the API guard works them out.
 * `custom` is null when the organization simply has its plan's modules (full price).
 */
export async function tenantModules(p: PTx, tenantId: string) {
  const sub = await p.subscription.findFirst({
    where: { tenantId, status: { in: ['active', 'trialing'] } }, include: { plan: { include: { features: true } } }, orderBy: { currentPeriodEnd: 'desc' },
  }) ?? await p.subscription.findFirst({ where: { tenantId }, include: { plan: { include: { features: true } } }, orderBy: { currentPeriodEnd: 'desc' } });
  const planFeatures = new Set<string>((sub?.plan.features ?? []).map((f) => f.featureKey));
  const overrides = await p.tenantEntitlement.findMany({ where: { tenantId } });
  const features = new Set(planFeatures);
  for (const o of overrides) { if (o.enabled) features.add(o.featureKey); else features.delete(o.featureKey); }
  const custom = overrides.some((o) => MODULE_FEATURES.has(o.featureKey as FeatureKey));
  const planModules = modulesOn(planFeatures);
  const modules = modulesOn(features);
  // Module prices apply only when the modules differ from the plan; switching services off keeps the plan's price.
  const priced = custom && modules.join() !== planModules.join();
  return { plan: sub?.plan ?? null, planModules, modules, servicesOff: servicesOff(features), planServicesOff: servicesOff(planFeatures), custom, priced };
}

/**
 * Per-user monthly price a customer pays for one licence product: the full price, or — when the owner gave the
 * customer only some modules — the total of those modules' prices (never more than the full price).
 */
export async function tenantMonthlyPaise(p: PTx, tenantId: string | null, fullMonthlyPaise: number) {
  if (!tenantId) return { monthlyPaise: fullMonthlyPaise, modules: null as string[] | null };
  const m = await tenantModules(p, tenantId);
  if (!m.priced) return { monthlyPaise: fullMonthlyPaise, modules: null };
  const { prices, tiers } = await modulePriceList(p);
  return { monthlyPaise: moduleQuote(fullMonthlyPaise, m.modules, prices, tiers).monthlyPaise, modules: m.modules };
}

/** Owner: module price list, and which modules each customer organization gets (Platform Console → Customers). */
export class TenantModulesController {
  constructor(private db: DbService) {}

  private audit(tx: Tx, tenantId: string | null, entity: string, entityId: string, action: string, oldValue: unknown, newValue: unknown) {
    return appendAudit(tx, { tenantId, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, oldValue: oldValue as never, newValue: newValue as never });
  }

  async prices() {
    return { modules: LICENCE_MODULES, ...(await modulePriceList(this.db.platform)) };
  }

  setPrices(body: unknown) {
    const input = parse(PricesBody, body);
    return this.db.platform.$transaction(async (tx) => {
      const old = await modulePriceList(tx);
      const prices = cleanModulePrices(input.prices);
      const tiers = input.tiers ? cleanModuleTiers(input.tiers) : old.tiers;
      const data = { modulePrices: prices, moduleTiers: tiers as unknown as Prisma.InputJsonValue };
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
      await this.audit(tx, null, 'platform_setting', 'default', 'platform.module_prices_updated', old, { prices, tiers });
      return { prices, tiers };
    });
  }

  private async licence(p: PTx, planCode: string | null, fallbackMonthly: number) {
    const product = planCode ? await p.platformProduct.findFirst({ where: { planCode, kind: 'licence', isActive: true }, orderBy: { position: 'asc' } }) : null;
    return { product: product ? { code: product.code, name: product.name } : null, fullMonthlyPaise: product?.priceMonthlyPaise ?? fallbackMonthly };
  }

  async get(tenantId: string) {
    const id = parse(Id, tenantId);
    const p = this.db.platform;
    if (!(await p.tenant.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
    const m = await tenantModules(p, id);
    const { product, fullMonthlyPaise } = await this.licence(p, m.plan?.code ?? null, m.plan?.pricePerUserPaise ?? 0);
    const { prices, tiers } = await modulePriceList(p);
    const q = moduleQuote(fullMonthlyPaise, m.modules, prices, tiers);
    return {
      plan: m.plan ? { code: m.plan.code, name: m.plan.name } : null, product, custom: m.custom, modules: m.modules, planModules: m.planModules,
      servicesOff: m.servicesOff, planServicesOff: m.planServicesOff,
      fullMonthlyPaise, monthlyPaise: m.priced ? q.monthlyPaise : fullMonthlyPaise, comboDiscountPct: m.priced ? q.discountPct : 0, prices, tiers,
    };
  }

  set(tenantId: string, body: unknown) {
    const id = parse(Id, tenantId);
    const input = parse(ModulesBody, body);
    return this.db.platform.$transaction(async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id }, select: { id: true } });
      if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
      const before = await tenantModules(tx, id);
      // Only module features are touched; other per-organization switches stay as they are.
      await tx.tenantEntitlement.deleteMany({ where: { tenantId: id, featureKey: { in: [...MODULE_FEATURES] } } });
      const off = [...new Set(input.servicesOff ?? [])];
      const optedIn = [...new Set(input.servicesOn ?? [])];
      const modules = input.modules ?? (off.length || optedIn.length ? before.planModules : null);
      if (modules) await tx.tenantEntitlement.createMany({ data: moduleEntitlements(modules, off, optedIn).map((e) => ({ tenantId: id, ...e })) });
      const after = await tenantModules(tx, id);
      await this.audit(tx, id, 'tenant', id, 'platform.tenant_modules_updated',
        { modules: before.modules, servicesOff: before.servicesOff, custom: before.custom },
        { modules: modules ? normaliseModules(modules) : null, servicesOff: after.servicesOff, custom: after.custom });
      return { modules: after.modules, custom: after.custom };
    }).then(() => this.get(id));
  }
}

/** Routes of TenantModulesController (Express). */
export const TenantModulesRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new TenantModulesController(get(DbService)) }, (r, c) => {
  r.get('module-prices', { console: ['pricing.view', 'licences.view'] }, () => c.prices());
  r.put('module-prices', { console: 'pricing.manage' }, (req) => c.setPrices(req.body));
  r.get('tenants/:id/modules', { console: 'licences.view' }, (req) => c.get(param(req, 'id')));
  r.put('tenants/:id/modules', { console: 'licences.manage' }, (req) => c.set(param(req, 'id'), req.body));
});
