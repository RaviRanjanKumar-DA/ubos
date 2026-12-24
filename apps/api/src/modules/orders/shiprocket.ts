import type { CourierRate, ParcelBox } from '@ubos/shared';
import { isDevMode } from '../../common/env';
import { publicFetch } from '../../common/ssrf';
import type { IntegrationConfig } from '../integration-runtime';

/** SHIPROCKET_STANDIN_URL points the calls at a local stand-in for tests (development only, ignored in production). */
const base = () => `${(isDevMode() && process.env.SHIPROCKET_STANDIN_URL?.replace(/\/$/, '')) || 'https://apiv2.shiprocket.in'}/v1/external`;

export class CourierError extends Error {
  constructor(message: string, public auth = false) { super(message); }
}

export interface PickupPlace { name: string; pincode: string; city: string }
export interface Receiver { name: string; phone: string; email: string | null; address: string; city: string; state: string; pincode: string }
export interface ParcelLine { name: string; sku: string; qty: number; unitPaise: number; gstRate: number }
export interface Tracked { text: string | null; expectedOn: string | null; deliveredAt: Date | null; steps: { at: string; text: string; place: string }[] }

/**
 * Sign-ins are kept in memory: a token of Shiprocket lasts 10 days. A refused password is remembered for a while too,
 * because Shiprocket locks an account after a few wrong ones.
 */
const signIns = new Map<string, { password: string; token: string | null; until: number }>();
const TOKEN_MS = 8 * 86_400_000, REFUSED_MS = 10 * 60_000;

/** Shiprocket puts its reason in different places. */
function reason(body: unknown): string {
  const b = body as { message?: unknown; errors?: Record<string, unknown>; response?: { data?: { awb_assign_error?: unknown } } } | null;
  const parts = [b?.response?.data?.awb_assign_error, b?.message, ...Object.values(b?.errors ?? {}).flat()].filter((x): x is string => typeof x === 'string' && !!x.trim());
  return [...new Set(parts)].join(' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

async function http(path: string, init: RequestInit) {
  const res = await publicFetch(base() + path, { ...init, signal: AbortSignal.timeout(25_000), headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers as Record<string, string>) } })
    .catch(() => { throw new CourierError('Shiprocket did not answer. Please try again in a few minutes.'); });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

/** The customer's own Shiprocket account. */
export class Shiprocket {
  constructor(private tenantId: string, private cfg: IntegrationConfig) {}

  private async token(fresh = false) {
    const { email, password } = this.cfg.values, key = `${this.tenantId}:${email}`, known = signIns.get(key);
    const refused = () => new CourierError('Shiprocket did not accept the API user email or password. Check them under Integrations → Shiprocket.', true);
    if (!fresh && known && known.password === password && known.until > Date.now()) {
      if (!known.token) throw refused();
      return known.token;
    }
    const r = await http('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    const token = typeof r.body?.token === 'string' ? r.body.token : null;
    if (!token && r.status >= 500) throw new CourierError('Shiprocket did not answer. Please try again in a few minutes.');
    signIns.set(key, { password, token, until: Date.now() + (token ? TOKEN_MS : REFUSED_MS) });
    if (!token) throw refused();
    return token;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown) {
    const go = async (fresh: boolean) => http(path, { method, headers: { Authorization: `Bearer ${await this.token(fresh)}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    let r = await go(false);
    if (r.status === 401) r = await go(true);
    if (r.status === 401 || r.status === 403) throw new CourierError('This Shiprocket API user may not do this. Check its rights in Shiprocket.', true);
    if (r.status >= 500 || !r.body) throw new CourierError('Shiprocket did not answer. Please try again in a few minutes.');
    return { ok: r.status < 300, body: r.body };
  }

  async pickups(): Promise<PickupPlace[]> {
    const r = await this.call('GET', '/settings/company/pickup');
    const rows = (r.body.data as { shipping_address?: Record<string, unknown>[] } | undefined)?.shipping_address ?? [];
    return rows.map((a) => ({ name: String(a.pickup_location ?? ''), pincode: String(a.pin_code ?? ''), city: String(a.city ?? '') })).filter((a) => a.name && /^\d{6}$/.test(a.pincode));
  }

  /** Who takes this parcel, for how much and how fast. */
  async rates(q: { from: string; to: string; box: ParcelBox; cod: boolean; valuePaise: number }): Promise<CourierRate[]> {
    const p = new URLSearchParams({ pickup_postcode: q.from, delivery_postcode: q.to, weight: String(q.box.weightG / 1000), length: String(q.box.lengthCm), breadth: String(q.box.breadthCm), height: String(q.box.heightCm), cod: q.cod ? '1' : '0', declared_value: String(Math.round(q.valuePaise / 100)) });
    const r = await this.call('GET', `/courier/serviceability/?${p}`);
    const rows = (r.body.data as { available_courier_companies?: Record<string, unknown>[] } | undefined)?.available_courier_companies ?? [];
    if (!r.ok && !/service|courier/i.test(reason(r.body))) throw new CourierError(reason(r.body) || 'Shiprocket gave no prices');
    return rows.filter((c) => Number(c.courier_company_id) > 0 && Number(c.rate) >= 0 && c.rate != null).map((c) => ({
      id: Number(c.courier_company_id), name: String(c.courier_name ?? '').slice(0, 80), ratePaise: Math.round(Number(c.rate) * 100),
      days: Number(c.estimated_delivery_days) > 0 ? Number(c.estimated_delivery_days) : null, by: c.etd ? String(c.etd).slice(0, 30) : null, rating: Number(c.rating) > 0 ? Number(c.rating) : null, cod: Number(c.cod) === 1,
    })).filter((c) => !q.cod || c.cod);
  }

  async createOrder(o: { reference: string; pickup: string; to: Receiver; lines: ParcelLine[]; box: ParcelBox; cod: boolean; valuePaise: number }) {
    const [first, ...rest] = o.to.name.split(' ');
    const r = await this.call('POST', '/orders/create/adhoc', {
      order_id: o.reference, order_date: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' '), pickup_location: o.pickup,
      billing_customer_name: first, billing_last_name: rest.join(' '), billing_address: o.to.address, billing_city: o.to.city, billing_pincode: o.to.pincode, billing_state: o.to.state, billing_country: 'India', billing_email: o.to.email ?? '', billing_phone: o.to.phone, shipping_is_billing: true,
      order_items: o.lines.map((l) => ({ name: l.name.slice(0, 200), sku: l.sku, units: l.qty, selling_price: l.unitPaise / 100, tax: l.gstRate })),
      payment_method: o.cod ? 'COD' : 'Prepaid', sub_total: o.valuePaise / 100, length: o.box.lengthCm, breadth: o.box.breadthCm, height: o.box.heightCm, weight: o.box.weightG / 1000,
    });
    if (!r.body.order_id || !r.body.shipment_id) throw new CourierError(reason(r.body) || 'Shiprocket did not take this parcel');
    return { orderId: String(r.body.order_id), shipmentId: String(r.body.shipment_id) };
  }

  /** From here on the courier charge is taken from the customer's Shiprocket wallet. */
  async assign(shipmentId: string, courierId: number) {
    const r = await this.call('POST', '/courier/assign/awb', { shipment_id: Number(shipmentId), courier_id: courierId });
    const d = (r.body.response as { data?: Record<string, unknown> } | undefined)?.data ?? {};
    if (Number(r.body.awb_assign_status) !== 1 || !d.awb_code) throw new CourierError(reason(r.body) || 'This courier did not take the parcel. Choose another one.');
    return { awb: String(d.awb_code).slice(0, 80), courier: String(d.courier_name ?? '').slice(0, 80) };
  }

  async askPickup(shipmentId: string) {
    const r = await this.call('POST', '/courier/generate/pickup', { shipment_id: [Number(shipmentId)] });
    if (Number(r.body.pickup_status) !== 1 && !/already/i.test(reason(r.body))) throw new CourierError(reason(r.body) || 'The pickup could not be asked for');
  }

  async label(shipmentId: string) {
    const r = await this.call('POST', '/courier/generate/label', { shipment_id: [Number(shipmentId)] });
    if (typeof r.body.label_url !== 'string') throw new CourierError(reason(r.body) || 'Shiprocket gave no label');
    return r.body.label_url;
  }

  async cancel(orderId: string) {
    const r = await this.call('POST', '/orders/cancel', { ids: [Number(orderId)] }), why = reason(r.body);
    if (!r.ok && !/already.*cancel/i.test(why)) throw new CourierError(why || 'Shiprocket did not cancel this booking');
  }

  async track(awb: string): Promise<Tracked> {
    const r = await this.call('GET', `/courier/track/awb/${encodeURIComponent(awb)}`);
    const d = (r.body.tracking_data ?? {}) as { shipment_track?: Record<string, unknown>[]; shipment_track_activities?: Record<string, unknown>[] | null; etd?: unknown };
    const now = d.shipment_track?.[0], date = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) && !String(v).startsWith('0000') ? String(v) : null);
    const time = (v: unknown) => { const s = date(v), at = s && s.length > 10 ? new Date(`${s.slice(0, 19).replace(' ', 'T')}+05:30`) : null; return at && !Number.isNaN(at.getTime()) ? at : null; };
    return {
      text: now?.current_status ? String(now.current_status).slice(0, 120) : null, expectedOn: date(now?.edd ?? d.etd)?.slice(0, 10) ?? null, deliveredAt: time(now?.delivered_date),
      steps: (d.shipment_track_activities ?? []).slice(0, 60).map((a) => ({ at: time(a.date)?.toISOString() ?? '', text: String(a.activity ?? a.status ?? '').slice(0, 200), place: String(a.location ?? '').slice(0, 120) })),
    };
  }
}
