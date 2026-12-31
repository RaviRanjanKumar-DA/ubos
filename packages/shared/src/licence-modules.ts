import { FEATURES, type FeatureKey } from './permissions';

/**
 * Sellable modules: what the Platform Owner switches on or off for a customer when selling a licence. Each module is a
 * group of plan features; the server blocks every API of a feature that is off, and the customer's menu hides it.
 * "Leads & Sales" is the base of every licence and cannot be switched off.
 */
/** A service inside a module. `optIn`: off until the owner ticks it (e.g. something UBOS pays for per use). */
export interface LicenceService { key: FeatureKey; label: string; optIn?: boolean; /** Works only together with this service, e.g. memberships make invoices. */ needs?: FeatureKey }

export interface LicenceModule {
  key: string;
  label: string;
  description: string;
  /** The module's own features: the module is on when all of these are on. */
  features: FeatureKey[];
  /** Services inside the module the owner can switch off one by one (each is a plan feature too). */
  services?: LicenceService[];
  required?: boolean;
}
const svc = (key: FeatureKey, needs?: FeatureKey): LicenceService => ({ key, label: FEATURES[key] as string, ...(needs ? { needs } : {}) });

export const LICENCE_MODULES: LicenceModule[] = [
  { key: 'sales', label: 'Leads & Sales', required: true, features: ['module.crm'],
    services: [svc('svc.orders'), svc('svc.courier', 'svc.orders'), svc('svc.store', 'svc.orders'), svc('svc.contracts'), svc('svc.processes'), svc('svc.incentives'), svc('svc.access'), svc('svc.custom_modules'), svc('svc.files'), svc('svc.ownapp')],
    description: 'Leads, customers, lists, products, quotes, contracts, processes, approvals, sales orders, online store, courier booking, incentives, follow-up tasks, shared files, own app for customers' },
  { key: 'followups', label: 'Follow-ups & Calling', features: ['module.followups'],
    services: [svc('svc.bulkcalls'), svc('svc.ai_calls', 'svc.bulkcalls'), { key: 'module.telephony', label: 'Cloud calling & IVR' }, { key: 'module.sim_calling', label: 'SIM calling (phone app)' }, { key: 'module.whatsapp', label: 'WhatsApp inbox & chatbot' }, svc('svc.whatsapp_crm', 'module.whatsapp'), svc('svc.whatsapp_shop', 'module.whatsapp'), svc('svc.bulk_messages')],
    description: 'Calls, SIM calling app, IVR, call campaigns, dialer, AI calling, SMS & email, bulk messages, WhatsApp inbox and CRM, chatbot, WhatsApp shop' },
  { key: 'marketing', label: 'Marketing', features: ['module.marketing'],
    services: [svc('svc.website'), svc('svc.social'), svc('svc.reviews')],
    description: 'Email campaigns, social media post calendar, Google reviews, website, landing pages, website visitors, source ROI' },
  { key: 'support', label: 'Help desk', features: ['module.support'],
    services: [svc('svc.surveys')],
    description: 'Tickets, support calls (with Follow-ups & Calling), knowledge base, public help centre, surveys and ratings' },
  { key: 'finance', label: 'Accounts & Finance', features: ['module.finance'],
    services: [svc('svc.invoices'), svc('svc.pos', 'svc.invoices'), svc('svc.memberships', 'svc.invoices'), svc('svc.checkout', 'svc.invoices'), svc('svc.loyalty', 'svc.invoices'), svc('svc.expenses'), svc('svc.purchases'), svc('svc.gst', 'svc.invoices'), svc('svc.einvoice', 'svc.invoices'), svc('svc.pnl'), svc('svc.books'), svc('svc.accounting'), { key: 'module.inventory', label: 'Inventory' }, svc('svc.lots', 'module.inventory')],
    description: 'Invoices, shop counter (POS) with barcodes, memberships, checkout pages, loyalty points, collections, expenses, purchases and suppliers, GST return reports, e-invoices and e-way bills, profit & loss, books with balance sheet and bank matching, accounting sync, inventory with batches, serial numbers and expiry dates' },
  { key: 'hr', label: 'HR & Payroll', features: ['module.hrms'],
    services: [svc('svc.hr_employees'), svc('svc.hr_attendance'), svc('svc.hr_payroll'), svc('svc.hr_assets'), svc('svc.recruitment')],
    description: 'Employees, attendance, leave, assets, payroll, payslips, hiring with a job page and offer letters' },
  { key: 'projects', label: 'Projects & Timesheet', features: ['module.projects'],
    services: [svc('svc.timesheets')],
    description: 'Projects, tasks, milestones, timesheets' },
  { key: 'field', label: 'Field sales', features: ['module.field'],
    description: 'Field visits, beat plans, check-in at customers' },
  { key: 'events', label: 'Events & courses', features: ['module.events'],
    services: [svc('svc.courses'), svc('svc.class_videos'), svc('svc.tests'), svc('svc.batches'), svc('svc.certificates'), svc('svc.training', 'svc.courses'), svc('svc.community')],
    description: 'Workshops and events, registrations, courses, class videos, tests, batches, certificates, staff training, customer community' },
  { key: 'partners', label: 'Partners & dealers', features: ['module.partners'],
    services: [svc('svc.affiliates')],
    description: 'Partners, dealer portal, commissions, affiliate links' },
  { key: 'automation', label: 'Automation & Apps', features: ['module.workflows'],
    services: [{ key: 'module.integrations', label: 'Apps, webhooks & API' }],
    description: 'Workflows, rules & sequences, webhooks & API, apps and marketplace' },
  { key: 'ai', label: 'AI', features: ['module.ai'],
    services: [svc('svc.ai_assistant'), svc('svc.ai_agents')],
    description: 'AI assistant and AI agents' },
];
export const LICENCE_MODULE_KEYS = LICENCE_MODULES.map((m) => m.key);
/** Every feature that belongs to a sellable module or one of its services (the rest, e.g. extra business lines, stay with the plan). */
export const MODULE_FEATURES = new Set<FeatureKey>(LICENCE_MODULES.flatMap((m) => [...m.features, ...(m.services ?? []).map((x) => x.key)]));
/** Every service key, and the module each belongs to. */
export const SERVICE_MODULE = new Map<string, string>(LICENCE_MODULES.flatMap((m) => (m.services ?? []).map((x) => [x.key, m.key] as [string, string])));

/** Services that cannot work without another one. */
export const NEEDS = new Map<FeatureKey, FeatureKey>(LICENCE_MODULES.flatMap((m) => (m.services ?? []).flatMap((x) => (x.needs ? [[x.key, x.needs] as [FeatureKey, FeatureKey]] : []))));
/** A feature list without services whose needed service is missing. */
export const withoutOrphans = (features: string[]) => features.filter((f) => { const need = NEEDS.get(f as FeatureKey); return !need || features.includes(need); });

/** Modules that are on: a module counts as on when every one of its own features is on. */
export function modulesOn(features: Iterable<string>): string[] {
  const set = new Set(features);
  return LICENCE_MODULES.filter((m) => m.features.every((f) => set.has(f))).map((m) => m.key);
}

/** Services that are off although their module is on. */
export function servicesOff(features: Iterable<string>): string[] {
  const set = new Set(features);
  const on = new Set(modulesOn(set));
  return LICENCE_MODULES.filter((m) => on.has(m.key)).flatMap((m) => (m.services ?? []).filter((x) => !set.has(x.key)).map((x) => x.key));
}

/** Cleans a module choice from the owner: known keys only, base module always included, in catalogue order. */
export function normaliseModules(keys: string[]): string[] {
  const set = new Set(keys);
  return LICENCE_MODULES.filter((m) => m.required || set.has(m.key)).map((m) => m.key);
}

/**
 * The entitlement rows that make a tenant have exactly these modules: every module feature and service, on or off.
 * A service is on when its module is on and the owner did not switch it off; an opt-in service only when the owner
 * switched it on.
 */
export function moduleEntitlements(keys: string[], offServices: string[] = [], onServices: string[] = []): { featureKey: FeatureKey; enabled: boolean }[] {
  const on = new Set(normaliseModules(keys));
  const off = new Set(offServices);
  const optedIn = new Set(onServices);
  const out = new Map<FeatureKey, boolean>();
  for (const m of LICENCE_MODULES) {
    for (const f of m.features) out.set(f, (out.get(f) ?? false) || on.has(m.key));
    for (const x of m.services ?? []) out.set(x.key, (out.get(x.key) ?? false) || (on.has(m.key) && (x.optIn ? optedIn.has(x.key) && !off.has(x.key) : !off.has(x.key))));
  }
  for (const [k, need] of NEEDS) if (!out.get(need)) out.set(k, false);
  return [...out].map(([featureKey, enabled]) => ({ featureKey, enabled }));
}

/**
 * A plan's features with the service features (svc.*) of every module it includes: those used to come with the module.
 * Older plan features that are also services (cloud calling, WhatsApp, inventory …) are never added: a plan keeps its own.
 */
export function withServices(features: string[]): string[] {
  const out = new Set(features);
  for (const m of LICENCE_MODULES) if (m.features.every((f) => out.has(f))) for (const x of m.services ?? []) if (x.key.startsWith('svc.') && !x.optIn) out.add(x.key);
  return [...out];
}

/** Owner's per-module price list: paise per user per month, by module key. */
export type ModulePrices = Record<string, number>;
export const MAX_MODULE_PRICE_PAISE = 10_000_000; // ₹1,00,000 per user per month

/** Cleans a stored or posted price list: known module keys, whole paise, 0 to the max. */
export function cleanModulePrices(raw: unknown): ModulePrices {
  const out: ModulePrices = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of LICENCE_MODULE_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(0, Math.min(MAX_MODULE_PRICE_PAISE, Math.round(v)));
  }
  return out;
}

/**
 * Combo discount: a customer who takes at least `minModules` modules (Leads & Sales counts) gets `discountPct` off the
 * total of their module prices. The owner sets the steps, e.g. 3 modules → 8% off, 4 or more → 12% off.
 */
export interface ModuleTier { minModules: number; discountPct: number }
export const MAX_MODULE_TIER_PCT = 90;

/** Cleans a stored or posted list of combo steps: whole numbers in range, one per module count, sorted. */
export function cleanModuleTiers(raw: unknown): ModuleTier[] {
  if (!Array.isArray(raw)) return [];
  const by = new Map<number, number>();
  for (const t of raw.slice(0, LICENCE_MODULES.length)) {
    if (!t || typeof t !== 'object') continue;
    const min = Math.round(Number((t as ModuleTier).minModules));
    const pct = Math.round(Number((t as ModuleTier).discountPct));
    if (min >= 2 && min <= LICENCE_MODULES.length && pct >= 1 && pct <= MAX_MODULE_TIER_PCT) by.set(min, pct);
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([minModules, discountPct]) => ({ minModules, discountPct }));
}

/** The best combo discount for this many modules (0 when no step applies). */
export function moduleTierPct(count: number, tiers: ModuleTier[]): number {
  return tiers.filter((t) => count >= t.minModules).reduce((best, t) => Math.max(best, t.discountPct), 0);
}

/**
 * Per-user monthly price for a customer with only some modules: the total of the chosen modules' prices, less the combo
 * discount for taking several, never more than the full licence price. With every module on, or with no price list
 * set, it is the full price.
 */
export function moduleQuote(fullMonthlyPaise: number, chosen: string[], prices: ModulePrices, tiers: ModuleTier[] = []) {
  const keys = normaliseModules(chosen);
  const full = { sumPaise: fullMonthlyPaise, discountPct: 0, discountPaise: 0, monthlyPaise: fullMonthlyPaise, capped: false };
  if (keys.length === LICENCE_MODULES.length) return full;
  if (!LICENCE_MODULE_KEYS.some((k) => typeof prices[k] === 'number')) return full;
  const sum = keys.reduce((n, k) => n + (prices[k] ?? 0), 0);
  const discountPct = moduleTierPct(keys.length, tiers);
  const discountPaise = Math.round((sum * discountPct) / 100);
  const after = Math.max(0, sum - discountPaise);
  return { sumPaise: sum, discountPct, discountPaise, monthlyPaise: Math.min(fullMonthlyPaise, after), capped: after > fullMonthlyPaise };
}

export function moduleMonthlyPaise(fullMonthlyPaise: number, chosen: string[], prices: ModulePrices, tiers: ModuleTier[] = []): number {
  return moduleQuote(fullMonthlyPaise, chosen, prices, tiers).monthlyPaise;
}

/** Short text for an order line, e.g. "Leads & Sales + HR & Payroll". */
export function modulesLabel(keys: string[]): string {
  const on = new Set(normaliseModules(keys));
  return LICENCE_MODULES.filter((m) => on.has(m.key)).map((m) => m.label).join(' + ');
}

/** Every feature key is known, so a stray key in the database cannot become a module. */
export const isFeatureKey = (k: string): k is FeatureKey => Object.prototype.hasOwnProperty.call(FEATURES, k);
