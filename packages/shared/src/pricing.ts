/**
 * Pricing rules (slice 5.17): volume / tier prices, bundles and discount limits.
 * Pure functions, so the API, the quote editor and the tests price a quote the same way.
 *
 * Words used here:
 * - list price: the product's price in the price list (or its MRP).
 * - rule price: the list price after automatic rules (tier for the quantity, bundle). Rules never need approval.
 * - offered price: what the salesperson puts on the quote. Only the gap between rule price and offered price is
 *   the salesperson's own discount, which is checked against their role's limit.
 */

export interface PriceTier { minQty: number; pricePaise: number }
export interface BundleRule { id: string; name: string; discountPct: number; items: { packageId: string; qty: number }[] }
export interface RuleLine { packageId: string | null; qty: number; listPricePaise: number; tiers?: PriceTier[] }
export interface PricedLine { rulePricePaise: number; tier: PriceTier | null; bundleId: string | null; note: string | null }

export const MAX_TIERS = 10;
export const MAX_BUNDLE_ITEMS = 20;

/** Checks and sorts tiers. Each tier needs a larger quantity and a lower price than the one before, all below the list price. */
export function cleanTiers(raw: unknown, listPricePaise: number): PriceTier[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error('Tiers must be a list');
  if (raw.length > MAX_TIERS) throw new Error(`At most ${MAX_TIERS} tiers`);
  const tiers = raw.map((t) => {
    const minQty = Number((t as PriceTier)?.minQty), pricePaise = Number((t as PriceTier)?.pricePaise);
    if (!Number.isInteger(minQty) || minQty < 2 || minQty > 100_000) throw new Error('A tier starts at a quantity of 2 or more');
    if (!Number.isInteger(pricePaise) || pricePaise < 0) throw new Error('A tier price must be a whole number of paise, 0 or more');
    return { minQty, pricePaise };
  }).sort((a, b) => a.minQty - b.minQty);
  let prevQty = 1, prevPrice = listPricePaise;
  for (const t of tiers) {
    if (t.minQty === prevQty) throw new Error(`Two tiers start at ${t.minQty}`);
    if (t.pricePaise >= prevPrice) throw new Error(`The price from ${t.minQty} must be lower than the price for fewer`);
    prevQty = t.minQty; prevPrice = t.pricePaise;
  }
  return tiers;
}

/** The price for a quantity: the tier with the highest starting quantity that the quantity reaches. */
export function tierPrice(listPricePaise: number, tiers: PriceTier[] | undefined, qty: number): { pricePaise: number; tier: PriceTier | null } {
  let best: PriceTier | null = null;
  for (const t of tiers ?? []) if (qty >= t.minQty && (!best || t.minQty > best.minQty)) best = t;
  return { pricePaise: best ? best.pricePaise : listPricePaise, tier: best };
}

/** The next tier above the current quantity, for "buy N for ₹X each" suggestions. */
export function nextTier(tiers: PriceTier[] | undefined, qty: number): PriceTier | null {
  return (tiers ?? []).filter((t) => t.minQty > qty).sort((a, b) => a.minQty - b.minQty)[0] ?? null;
}

/**
 * Bundles: a bundle applies when the quote holds every product of it in at least the bundle's quantity. Its percentage
 * comes off every unit of those lines. A line takes part in one bundle at most; bigger percentages are tried first.
 */
export function applyBundles(lines: { packageId: string | null; qty: number }[], bundles: BundleRule[]) {
  const used = new Map<number, BundleRule>();
  const applied: { bundle: BundleRule; lines: number[] }[] = [];
  const nearly: { bundle: BundleRule; missing: { packageId: string; qty: number }[] }[] = [];
  for (const b of [...bundles].sort((x, y) => y.discountPct - x.discountPct || x.name.localeCompare(y.name))) {
    if (!b.items.length) continue;
    const idx: number[] = [], missing: { packageId: string; qty: number }[] = [];
    for (const item of b.items) {
      const i = lines.findIndex((l, n) => l.packageId === item.packageId && !used.has(n) && !idx.includes(n));
      if (i < 0) missing.push({ packageId: item.packageId, qty: item.qty });
      else if (lines[i].qty < item.qty) missing.push({ packageId: item.packageId, qty: item.qty - lines[i].qty });
      else idx.push(i);
    }
    if (!missing.length) { for (const i of idx) used.set(i, b); applied.push({ bundle: b, lines: idx }); }
    else if (idx.length > 0 && missing.length < b.items.length) nearly.push({ bundle: b, missing });
  }
  return { used, applied, nearly };
}

/** Rule price of every line: tier for the quantity, then any bundle percentage. Custom lines (no product) keep their price. */
export function priceByRules(lines: RuleLine[], bundles: BundleRule[]): PricedLine[] {
  const { used } = applyBundles(lines, bundles);
  return lines.map((l, i) => {
    if (!l.packageId) return { rulePricePaise: l.listPricePaise, tier: null, bundleId: null, note: null };
    const t = tierPrice(l.listPricePaise, l.tiers, l.qty);
    const b = used.get(i);
    const rule = b ? Math.round((t.pricePaise * (100 - b.discountPct)) / 100) : t.pricePaise;
    const notes = [t.tier ? `${t.tier.minQty}+ price` : null, b ? `${b.name} (−${b.discountPct}%)` : null].filter(Boolean);
    return { rulePricePaise: rule, tier: t.tier, bundleId: b?.id ?? null, note: notes.length ? notes.join(', ') : null };
  });
}

/**
 * A person's own discount limit in a business line: the highest limit among their roles that apply there.
 * A role without its own limit uses the business line's default.
 */
export function discountLimit(roleLimits: (number | null | undefined)[], workspaceDefault: number) {
  if (!roleLimits.length) return workspaceDefault;
  return Math.max(...roleLimits.map((r) => (r == null ? workspaceDefault : r)));
}

/** Who may approve a discount: an approver's roles without a limit approve any discount; otherwise up to their highest limit. */
export function approvalLimit(roleLimits: (number | null | undefined)[]) {
  if (!roleLimits.length) return 0;
  return roleLimits.some((r) => r == null) ? 100 : Math.max(...(roleLimits as number[]));
}

/** The salesperson's own discount, as a percentage of the rule value (custom lines left out). */
export function ownDiscountPct(lines: { packageId: string | null; qty: number; rulePricePaise: number; pricePaise: number }[]) {
  const products = lines.filter((l) => l.packageId);
  const rule = products.reduce((s, l) => s + l.rulePricePaise * l.qty, 0);
  const net = products.reduce((s, l) => s + l.pricePaise * l.qty, 0);
  return rule > 0 ? Math.max(0, ((rule - net) * 100) / rule) : 0;
}
