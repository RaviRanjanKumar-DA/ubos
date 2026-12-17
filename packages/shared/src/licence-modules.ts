import { FEATURES, type FeatureKey } from './permissions';

/**
 * Sellable modules: what the Platform Owner switches on or off for a customer when selling a licence. Each module is a
 * group of plan features; the server blocks every API of a feature that is off, and the customer's menu hides it.
 * "Leads & Sales" is the base of every licence and cannot be switched off.
 */
export interface LicenceModule {
  key: string;
  label: string;
  description: string;
  features: FeatureKey[];
  required?: boolean;
}

export const LICENCE_MODULES: LicenceModule[] = [
  { key: 'sales', label: 'Leads & Sales', required: true, features: ['module.crm'],
    description: 'Leads, customers, lists, products, quotes, contracts, processes, approvals, sales orders, incentives, follow-up tasks' },
  { key: 'followups', label: 'Follow-ups & Calling', features: ['module.followups', 'module.telephony', 'module.sim_calling', 'module.whatsapp'],
    description: 'Calls, SIM calling app, IVR, call campaigns, dialer, SMS & email, WhatsApp inbox, chatbot' },
  { key: 'marketing', label: 'Marketing', features: ['module.marketing'],
    description: 'Email campaigns, landing pages, website visitors, source ROI' },
  { key: 'support', label: 'Help desk', features: ['module.support'],
    description: 'Tickets, knowledge base, public help centre' },
  { key: 'finance', label: 'Accounts & Finance', features: ['module.finance', 'module.inventory'],
    description: 'Invoices, collections, expenses, profit & loss, accounting sync, inventory' },
  { key: 'hr', label: 'HR & Payroll', features: ['module.hrms'],
    description: 'Employees, attendance, leave, assets, payroll, payslips' },
  { key: 'projects', label: 'Projects & Timesheet', features: ['module.projects'],
    description: 'Projects, tasks, milestones, timesheets' },
  { key: 'field', label: 'Field sales', features: ['module.field'],
    description: 'Field visits, beat plans, check-in at customers' },
  { key: 'events', label: 'Events & courses', features: ['module.events'],
    description: 'Workshops and events, registrations, class videos' },
  { key: 'partners', label: 'Partners & dealers', features: ['module.partners'],
    description: 'Partners, dealer portal, commissions' },
  { key: 'automation', label: 'Automation & Apps', features: ['module.workflows', 'module.integrations'],
    description: 'Workflows, rules & sequences, webhooks & API, apps and marketplace' },
  { key: 'ai', label: 'AI', features: ['module.ai'],
    description: 'AI assistant and AI agents' },
];
export const LICENCE_MODULE_KEYS = LICENCE_MODULES.map((m) => m.key);
/** Every feature that belongs to a sellable module (the rest, e.g. extra business lines, stay with the plan). */
export const MODULE_FEATURES = new Set<FeatureKey>(LICENCE_MODULES.flatMap((m) => m.features));

/** Modules that are on: a module counts as on when every one of its features is on. */
export function modulesOn(features: Iterable<string>): string[] {
  const set = new Set(features);
  return LICENCE_MODULES.filter((m) => m.features.every((f) => set.has(f))).map((m) => m.key);
}

/** Cleans a module choice from the owner: known keys only, base module always included, in catalogue order. */
export function normaliseModules(keys: string[]): string[] {
  const set = new Set(keys);
  return LICENCE_MODULES.filter((m) => m.required || set.has(m.key)).map((m) => m.key);
}

/** The entitlement rows that make a tenant have exactly these modules: every module feature, on or off. */
export function moduleEntitlements(keys: string[]): { featureKey: FeatureKey; enabled: boolean }[] {
  const on = new Set(normaliseModules(keys));
  const out = new Map<FeatureKey, boolean>();
  for (const m of LICENCE_MODULES) for (const f of m.features) out.set(f, (out.get(f) ?? false) || on.has(m.key));
  return [...out].map(([featureKey, enabled]) => ({ featureKey, enabled }));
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
 * Per-user monthly price for a customer with only some modules: the total of the chosen modules' prices, never more
 * than the full licence price. With every module on, or with no price list set, it is the full price.
 */
export function moduleMonthlyPaise(fullMonthlyPaise: number, chosen: string[], prices: ModulePrices): number {
  const keys = normaliseModules(chosen);
  if (keys.length === LICENCE_MODULES.length) return fullMonthlyPaise;
  if (!LICENCE_MODULE_KEYS.some((k) => typeof prices[k] === 'number')) return fullMonthlyPaise;
  const sum = keys.reduce((n, k) => n + (prices[k] ?? 0), 0);
  return Math.max(0, Math.min(fullMonthlyPaise, sum));
}

/** Short text for an order line, e.g. "Leads & Sales + HR & Payroll". */
export function modulesLabel(keys: string[]): string {
  const on = new Set(normaliseModules(keys));
  return LICENCE_MODULES.filter((m) => on.has(m.key)).map((m) => m.label).join(' + ');
}

/** Every feature key is known, so a stray key in the database cannot become a module. */
export const isFeatureKey = (k: string): k is FeatureKey => Object.prototype.hasOwnProperty.call(FEATURES, k);
