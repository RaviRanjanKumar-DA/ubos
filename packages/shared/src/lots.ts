import { dayGap } from './business-setup';

/** Batch and serial numbers with expiry dates (8.23): the rules, without a database. A "lot" is one batch, or one single piece with a serial number. */

export const LOT_KINDS = ['none', 'batch', 'serial'] as const;
export type LotKind = (typeof LOT_KINDS)[number];
/** Days before the end when UBOS starts to warn, unless the product says otherwise. */
export const EXPIRY_WARN_DAYS = 30;
export const lotCode = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();

export type Freshness = 'none' | 'fresh' | 'soon' | 'expired';
/** Goods may still be sold on the day that is printed on them. */
export function freshness(expiresOn: string | null, today: string, warnDays: number | null = null): Freshness {
  if (!expiresOn) return 'none';
  if (expiresOn < today) return 'expired';
  return dayGap(today, expiresOn) <= (warnDays ?? EXPIRY_WARN_DAYS) ? 'soon' : 'fresh';
}

export interface LotStock { lotId: string; qty: number; expiresOn: string | null }
export interface LotTake { lotId: string; qty: number }
/**
 * Which batches to take when nobody chose: what ends first goes first, batches without a date after those, and pieces
 * without a batch number last. Expired batches only when they may leave (sent back, counted out, moved). `short` is
 * what could not be found.
 */
export function pickLots(have: LotStock[], loose: number, need: number, o: { today: string; expiredToo: boolean; first?: string[] }): { take: LotTake[]; loose: number; short: number } {
  const first = new Set(o.first ?? []), rank = (l: LotStock) => [first.has(l.lotId) ? '0' : '1', l.expiresOn ?? '9999-99-99'].join();
  const take: LotTake[] = [];
  let left = need;
  for (const l of [...have].sort((a, b) => rank(a).localeCompare(rank(b)))) {
    if (!left) break;
    if (l.qty <= 0 || (!o.expiredToo && l.expiresOn && l.expiresOn < o.today)) continue;
    const qty = Math.min(l.qty, left);
    take.push({ lotId: l.lotId, qty }); left -= qty;
  }
  const fromLoose = Math.min(Math.max(0, loose), left);
  return { take, loose: fromLoose, short: left - fromLoose };
}

export interface LotIn { code: string; qty: number; mfgOn?: string | null; expiresOn?: string | null }
export type LotProblem = 'TOO_MANY' | 'TWICE' | 'SERIAL_QTY' | 'DATES';
/** Checks numbers typed for goods that come in. */
export function lotProblem(kind: LotKind, lots: LotIn[], qty: number): LotProblem | null {
  if (lots.reduce((n, l) => n + l.qty, 0) > qty) return 'TOO_MANY';
  if (new Set(lots.map((l) => lotCode(l.code))).size !== lots.length) return 'TWICE';
  if (kind === 'serial' && lots.some((l) => l.qty !== 1)) return 'SERIAL_QTY';
  return lots.some((l) => l.mfgOn && l.expiresOn && l.expiresOn < l.mfgOn) ? 'DATES' : null;
}
export const LOT_PROBLEMS: Record<LotProblem, string> = { TOO_MANY: 'More numbers than pieces', TWICE: 'A number is there twice', SERIAL_QTY: 'A serial number is for one piece', DATES: 'It cannot expire before it was made' };

/** Serial numbers as a barcode scanner or a copied column gives them: one per line, or split by commas or tabs. */
export const readSerials = (text: string) => [...new Set(text.split(/[\n\r,;\t]+/).map(lotCode).filter(Boolean))];
