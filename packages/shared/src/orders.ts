// Sales orders and stock (6.11): pure rules shared by the API, the web app and the tests.

export const ORDER_STATUSES = ['draft', 'confirmed', 'partially_dispatched', 'dispatched', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const DISPATCH_STATUSES = ['shipped', 'delivered', 'returned'] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];
export const STOCK_MOVE_KINDS = ['receive', 'adjust', 'transfer_in', 'transfer_out', 'reserve', 'release', 'dispatch', 'sale', 'return', 'sent_back'] as const;
export type StockMoveKind = (typeof STOCK_MOVE_KINDS)[number];
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: 'Draft', confirmed: 'Confirmed', partially_dispatched: 'Part dispatched', dispatched: 'Dispatched', delivered: 'Delivered', cancelled: 'Cancelled',
};

export interface OrderLine { qty: number; dispatchedQty: number }
export interface OrderDispatch { status: DispatchStatus }

/**
 * The status a confirmed order has from what was sent: nothing yet → confirmed, some → partially_dispatched, all →
 * dispatched, all sent and every live dispatch delivered → delivered. Draft and cancelled orders keep their status.
 */
export function orderStatusFrom(current: OrderStatus, lines: OrderLine[], dispatches: OrderDispatch[]): OrderStatus {
  if (current === 'draft' || current === 'cancelled') return current;
  const sent = lines.reduce((n, l) => n + l.dispatchedQty, 0);
  const all = lines.length > 0 && lines.every((l) => l.dispatchedQty >= l.qty);
  if (!sent) return 'confirmed';
  if (!all) return 'partially_dispatched';
  const live = dispatches.filter((d) => d.status !== 'returned');
  return live.length > 0 && live.every((d) => d.status === 'delivered') ? 'delivered' : 'dispatched';
}

/** Stock that can still be promised: on hand minus what confirmed orders hold. */
export const availableQty = (s: { onHand: number; reserved: number }) => s.onHand - s.reserved;

/** Low when what can be promised is at or under the reorder level (no level → never low). */
export function isLowStock(s: { onHand: number; reserved: number }, reorderLevel: number | null | undefined) {
  return reorderLevel != null && reorderLevel >= 0 && availableQty(s) <= reorderLevel;
}

/** Lines a dispatch may take: each at most what is left to send, at least one unit in all. Returns problems, or []. */
export function dispatchProblems(lines: { id: string; qty: number; dispatchedQty: number }[], take: { itemId: string; qty: number }[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!take.length || take.every((t) => t.qty <= 0)) out.push('Choose at least one item to send');
  for (const t of take) {
    const l = lines.find((x) => x.id === t.itemId);
    if (!l) { out.push('An item is not on this order'); continue; }
    if (seen.has(t.itemId)) out.push('An item is listed twice');
    seen.add(t.itemId);
    if (!Number.isInteger(t.qty) || t.qty < 0) out.push('Quantities are whole numbers');
    else if (t.qty > l.qty - l.dispatchedQty) out.push(`Only ${l.qty - l.dispatchedQty} left to send of an item`);
  }
  return [...new Set(out)];
}

/** Tracking links are shown to staff and customers: https only, no credentials, sane length. */
export function safeTrackingUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && !u.username && !u.password && u.toString().length <= 500 ? u.toString() : null;
  } catch { return null; }
}
