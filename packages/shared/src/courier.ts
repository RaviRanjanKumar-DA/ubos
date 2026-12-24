// Courier booking and tracking (8.24): pure rules shared by the API, the web app and the tests.

/** new: booking not finished; back: the goods are with the seller again. */
export const SHIPMENT_STATUSES = ['new', 'booked', 'moving', 'out', 'failed', 'delivered', 'returning', 'back', 'lost', 'cancelled'] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
export const SHIPMENT_NAMES: Record<ShipmentStatus, string> = {
  new: 'Booking not finished', booked: 'Waiting for pickup', moving: 'On its way', out: 'Out for delivery', failed: 'Delivery failed', delivered: 'Delivered',
  returning: 'Coming back', back: 'Came back', lost: 'Lost or damaged', cancelled: 'Booking cancelled',
};
/** Nothing more is expected from the courier. */
export const SHIPMENT_ENDED: ShipmentStatus[] = ['delivered', 'back', 'lost', 'cancelled'];
/** Somebody has to do something. */
export const SHIPMENT_PROBLEMS: ShipmentStatus[] = ['new', 'failed', 'returning', 'back', 'lost'];

/**
 * What the courier's own words mean. Couriers word things differently and add new texts, so the words are read, not a
 * fixed list; a text that says nothing known leaves the status as it was (null).
 */
export function shipmentStatus(text: string | null | undefined): ShipmentStatus | null {
  const s = (text ?? '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim();
  if (!s) return null;
  if (/\bRTO\b|RETURN TO ORIGIN|RETURNED? TO (SELLER|SHIPPER)/.test(s)) return /DELIVERED|ACKNOWLEDGED/.test(s) && !/UNDELIVERED|NOT DELIVERED/.test(s) ? 'back' : 'returning';
  if (/\b(LOST|DAMAGED|DESTROYED|DISPOSED)\b/.test(s)) return 'lost';
  if (/UNDELIVERED|NOT DELIVERED|DELIVERY FAILED|FAILED DELIVERY|\bNDR\b/.test(s)) return 'failed';
  if (/OUT FOR DELIVERY/.test(s)) return 'out';
  if (/OUT FOR PICKUP|PICKUP|AWB ASSIGNED|LABEL GENERATED|MANIFEST|NOT PICKED|\bNEW\b/.test(s) && !/PICKED UP|PICKUP (DONE|COMPLETE)/.test(s)) return 'booked';
  if (/CANCELL?ED/.test(s)) return 'cancelled';
  if (/PARTIAL/.test(s)) return 'failed';
  if (/DELIVERED|FULFILLED/.test(s)) return 'delivered';
  if (/PICKED UP|SHIPPED|TRANSIT|REACHED|ARRIVED|DELAYED|MISROUTED|PICKUP (DONE|COMPLETE)|IN FLIGHT|CUSTOM/.test(s)) return 'moving';
  return null;
}

export interface ParcelBox { weightG: number; lengthCm: number; breadthCm: number; heightCm: number }
/** Couriers charge for the space a light, big box takes: length × breadth × height ÷ 5000 kg, when that is more than its weight. */
export const chargedGrams = (b: ParcelBox) => Math.max(b.weightG, Math.ceil((b.lengthCm * b.breadthCm * b.heightCm) / 5));

/** The last 10 digits, which is how Indian couriers want a phone number; null when it is not an Indian mobile number. */
export function courierPhone(raw: string | null | undefined): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(n) ? n : null;
}

/** The PIN code inside an address, when there is exactly one. */
export function pinIn(address: string | null | undefined): string | null {
  const all = [...new Set((address ?? '').match(/(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/g)?.map((p) => p.replace(/\s/g, '')) ?? [])];
  return all.length === 1 ? all[0] : null;
}

export interface CourierRate { id: number; name: string; ratePaise: number; days: number | null; by: string | null; rating: number | null; cod: boolean }
/** Cheapest first; of the same price the faster one. */
export const sortRates = (rates: CourierRate[]) => [...rates].sort((a, b) => a.ratePaise - b.ratePaise || (a.days ?? 99) - (b.days ?? 99));
/** The cheapest and the fastest, to mark them in the list (none when there is only one offer). */
export function bestRates(rates: CourierRate[]) {
  if (rates.length < 2) return { cheapest: null, fastest: null };
  const quick = [...rates].filter((r) => r.days != null).sort((a, b) => a.days! - b.days! || a.ratePaise - b.ratePaise)[0];
  return { cheapest: sortRates(rates)[0].id, fastest: quick?.id ?? null };
}

/** Value of the goods in one dispatch, GST included, in paise. */
export const parcelValue = (lines: { qty: number; pricePaise: number; gstRate: number }[]) => lines.reduce((n, l) => n + Math.round(l.qty * l.pricePaise * (1 + l.gstRate / 100)), 0);

/** Hours until the courier is asked again. */
export const trackAgainHours = (s: ShipmentStatus) => (s === 'out' ? 1 : s === 'booked' ? 4 : 3);
/** A parcel without an end after this many days is no longer asked for by itself. */
export const TRACK_DAYS = 60;
