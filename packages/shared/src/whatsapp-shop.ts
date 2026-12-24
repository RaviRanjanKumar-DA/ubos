/** The shop inside WhatsApp (8.25): the product list Meta reads, the customer's cart, and the payment message. */

export type ShopGoods = 'service' | 'india' | 'other';
export type FeedGap = 'hidden' | 'no_photo' | 'photo_kind' | 'no_price';
export interface FeedProduct { id: string; name: string; description: string | null; category: string | null; pricePaise: number; showInGallery: boolean; photoType: string | null }

/** What a customer pays for one piece, GST included. A seller without a GSTIN charges none. */
export const withGst = (paise: number, gstBp: number, registered: boolean) => (registered ? paise + Math.round((paise * gstBp) / 10_000) : paise);

/** Why Meta would refuse this product, or null. Meta takes JPEG and PNG pictures only. */
export function feedGap(p: Pick<FeedProduct, 'showInGallery' | 'photoType' | 'pricePaise'>): FeedGap | null {
  if (!p.showInGallery) return 'hidden';
  if (!p.photoType) return 'no_photo';
  if (!['image/jpeg', 'image/png'].includes(p.photoType)) return 'photo_kind';
  return p.pricePaise > 0 ? null : 'no_price';
}

const plain = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The file Meta's Commerce Manager fetches on a schedule. The columns after `brand` are what India asks for. */
export function catalogueCsv(products: FeedProduct[], o: { brand: string; goods: ShopGoods; pageUrl: string; photoUrl: (id: string) => string }) {
  const head = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'brand', 'product_type', 'origin_country', 'wa_compliance_category'];
  const rows = products.filter((p) => !feedGap(p)).map((p) => {
    const title = plain(p.name).slice(0, 200);
    return [p.id, title, plain(p.description ?? '').slice(0, 5000) || `${title} from ${plain(o.brand)}`, 'in stock', 'new', `${(p.pricePaise / 100).toFixed(2)} INR`, o.pageUrl, o.photoUrl(p.id), plain(o.brand).slice(0, 100), plain(p.category ?? '').slice(0, 200),
      o.goods === 'india' ? 'IN' : '', o.goods === 'service' ? 'COUNTRY_ORIGIN_EXEMPT' : 'DEFAULT'];
  });
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

// ── The cart a customer sends ──

export interface ShopCartLine { retailerId: string; qty: number; askedPaise: number }

/** Reads the order message of WhatsApp. Whatever is not a sensible line is left out; the same product twice becomes one line. */
export function readCart(order: unknown): ShopCartLine[] {
  const items = (order as { product_items?: unknown } | null)?.product_items;
  const out = new Map<string, ShopCartLine>();
  for (const i of Array.isArray(items) ? items.slice(0, 100) : []) {
    const { product_retailer_id: id, quantity, item_price: price } = (i ?? {}) as Record<string, unknown>;
    const qty = Math.floor(Number(quantity)), asked = Math.round(Number(price) * 100);
    if (typeof id !== 'string' || !id || id.length > 100 || !(qty >= 1 && qty <= 100_000)) continue;
    const line = out.get(id);
    if (line) line.qty = Math.min(100_000, line.qty + qty);
    else out.set(id, { retailerId: id, qty, askedPaise: Number.isFinite(asked) && asked > 0 && asked < 1_000_000_000 ? asked : 0 });
  }
  return [...out.values()];
}

// ── The payment message ──

export interface BillLine { name: string; qty: number; unitPaise: number; discountPaise: number; taxablePaise: number; taxPaise: number }
export interface PayScreenLine { name: string; qty: number; paise: number }

/**
 * What the payment screen in WhatsApp lists. It must add up to the money asked for, to the paisa: when part of the bill
 * is already paid (or it is long), one line with the bill's number stands for all of it.
 */
export function payLines(lines: BillLine[], duePaise: number, billName: string): { lines: PayScreenLine[]; subtotalPaise: number; taxPaise: number } {
  const goods = lines.filter((l) => l.taxablePaise > 0);
  const out = goods.map((l) => (l.discountPaise || l.qty * l.unitPaise !== l.taxablePaise ? { name: `${l.qty > 1 ? `${l.qty} × ` : ''}${l.name}`.slice(0, 60), qty: 1, paise: l.taxablePaise } : { name: l.name.slice(0, 60), qty: l.qty, paise: l.unitPaise }));
  const subtotalPaise = goods.reduce((n, l) => n + l.taxablePaise, 0), taxPaise = lines.reduce((n, l) => n + l.taxPaise, 0);
  if (goods.length && goods.length === lines.length && goods.length <= 10 && subtotalPaise + taxPaise === duePaise) return { lines: out, subtotalPaise, taxPaise };
  return { lines: [{ name: billName.slice(0, 60), qty: 1, paise: duePaise }], subtotalPaise: duePaise, taxPaise: 0 };
}

export interface PayPlace { line1: string; line2: string; pincode: string }
export interface PayAsk {
  referenceId: string; config: string; duePaise: number; billName: string; lines: BillLine[]; expiresAt: Date; text: string;
  goods: ShopGoods; seller: { name: string } & PayPlace; buyer: { name: string; city: string | null; state: string | null } & PayPlace;
}

/** Why a bill cannot be paid inside WhatsApp, or null. WhatsApp must be told where the goods come from and where they go. */
export function payGap(a: Pick<PayAsk, 'goods' | 'seller' | 'buyer'>): 'origin' | 'seller' | 'address' | null {
  if (a.goods === 'other') return 'origin';
  if (!a.seller.line1 || !a.seller.pincode) return 'seller';
  return a.goods === 'india' && (!a.buyer.line1 || !a.buyer.pincode) ? 'address' : null;
}

const rupee = (value: number) => ({ value, offset: 100 });

/** Meta's `order_details` message: the customer sees the bill and pays with UPI or card without leaving the chat. */
export function payMessage(a: PayAsk) {
  const p = payLines(a.lines, a.duePaise, a.billName);
  const maker = { country_of_origin: 'India', importer_name: a.seller.name.slice(0, 200), importer_address: { address_line1: a.seller.line1, ...(a.seller.line2 ? { address_line2: a.seller.line2 } : {}), postal_code: a.seller.pincode, country_code: 'IN' } };
  return {
    type: 'order_details', body: { text: a.text.slice(0, 1024) },
    action: { name: 'review_and_pay', parameters: {
      reference_id: a.referenceId, type: a.goods === 'service' ? 'digital-goods' : 'physical-goods',
      ...(a.goods === 'service' ? {} : { beneficiaries: [{ name: a.buyer.name.slice(0, 200), address_line1: a.buyer.line1, ...(a.buyer.line2 ? { address_line2: a.buyer.line2 } : {}), ...(a.buyer.city ? { city: a.buyer.city } : {}), ...(a.buyer.state ? { state: a.buyer.state } : {}), country: 'India', postal_code: a.buyer.pincode }] }),
      payment_settings: [{ type: 'payment_gateway', payment_gateway: { type: 'razorpay', configuration_name: a.config, razorpay: { receipt: a.referenceId, notes: { bill: a.billName.slice(0, 256) } } } }],
      currency: 'INR', total_amount: rupee(a.duePaise),
      order: {
        status: 'pending', expiration: { timestamp: String(Math.floor(a.expiresAt.getTime() / 1000)), description: 'This payment request has ended.' },
        items: p.lines.map((l, i) => ({ retailer_id: `line-${i + 1}`, name: l.name, amount: rupee(l.paise), quantity: l.qty, ...maker })),
        subtotal: rupee(p.subtotalPaise), tax: { ...rupee(p.taxPaise), description: p.taxPaise ? 'GST' : 'GST included' },
      },
    } },
  };
}

/** The paid transaction in Meta's answer, only when it is for this request and for exactly this amount. */
export function paidTransaction(answer: unknown, want: { referenceId: string; amountPaise: number }): { state: 'paid'; id: string; at: Date | null } | { state: 'open' | 'failed' | 'odd' } {
  const a = answer as { reference_id?: string; status?: string; currency?: string; total_amount?: { value?: number; offset?: number }; transactions?: { id?: string; status?: string; updated_timestamp?: number | string }[] } | null;
  if (!a || a.reference_id !== want.referenceId) return { state: 'odd' };
  const t = a.transactions?.find((x) => x.status === 'success');
  if (a.status === 'captured' && t?.id) {
    const paise = Math.round((Number(a.total_amount?.value) * 100) / Number(a.total_amount?.offset ?? 100)), at = Number(t.updated_timestamp) * 1000;
    return a.currency === 'INR' && paise === want.amountPaise ? { state: 'paid', id: t.id.slice(0, 80), at: at > 0 && at <= Date.now() ? new Date(at) : null } : { state: 'odd' };
  }
  return { state: a.status === 'failed' || a.status === 'canceled' ? 'failed' : 'open' };
}
