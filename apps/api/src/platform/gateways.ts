import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Prisma, PrismaClient } from '@ubos/database';
import { HttpException } from '../http/exceptions';
import { decrypt } from '../auth/crypto';
import { isDevMode } from '../common/env';
import { publicFetch } from '../common/ssrf';

/**
 * UBOS's own payment gateways for licence orders. Orders, invoices and licences never talk to a gateway directly: they
 * call createLink / readWebhook here, so switching gateway (Platform Console → Settings → Online payment) needs no other
 * change. Adding a gateway = one more adapter below.
 */
export const PROVIDERS = ['razorpay', 'cashfree'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (p: unknown): p is Provider => typeof p === 'string' && (PROVIDERS as readonly string[]).includes(p);

export const PROVIDER_INFO: Record<Provider, { name: string; keyLabel: string; secretLabel: string; webhookSecret: boolean; keyPattern: RegExp; keyHint: string; events: string[] }> = {
  razorpay: {
    name: 'Razorpay', keyLabel: 'Key ID', secretLabel: 'Key secret', webhookSecret: true,
    keyPattern: /^rzp_(live|test)_[A-Za-z0-9]{6,40}$/, keyHint: 'A Razorpay key ID looks like rzp_live_… or rzp_test_…',
    events: ['payment_link.paid', 'payment_link.expired', 'payment_link.cancelled'],
  },
  cashfree: {
    name: 'Cashfree', keyLabel: 'App ID (client ID)', secretLabel: 'Secret key (client secret)', webhookSecret: false,
    keyPattern: /^[A-Za-z0-9_-]{6,80}$/, keyHint: 'Copy the App ID from Cashfree → Developers → API keys',
    events: ['Payment link events (PAYMENT_LINK_EVENT)'],
  },
};

type PTx = Prisma.TransactionClient | PrismaClient;
export interface GatewayAccount { provider: Provider; mode: 'test' | 'live'; keyId: string; secret: string; webhookSecret: string | null; base: string }
export interface LinkRequest {
  amountPaise: number; reference: string; orderId: string; description: string; expiresAt: Date; callbackUrl: string; notifyUrl: string;
  customer: { name: string; email: string | null; phone: string | null };
}
export type WebhookEvent =
  | { kind: 'paid'; linkId: string; paymentRef: string; amountPaise: number; currency: string }
  | { kind: 'closed'; linkId: string }
  | { kind: 'ignored' };

const DEFAULT_BASE: Record<Provider, Record<'test' | 'live', string>> = {
  razorpay: { test: 'https://api.razorpay.com', live: 'https://api.razorpay.com' },
  cashfree: { test: 'https://sandbox.cashfree.com', live: 'https://api.cashfree.com' },
};

function toAccount(row: { provider: string; mode: string; keyId: string; secretEnc: string; webhookSecretEnc: string | null; apiBase: string | null }): GatewayAccount | null {
  if (!isProvider(row.provider)) return null;
  const mode = row.mode === 'test' ? 'test' : 'live';
  // A stand-in address is only for local tests: on a real server the key secret must only ever go to the gateway itself.
  const base = (isDevMode() && row.apiBase ? row.apiBase : DEFAULT_BASE[row.provider][mode]).replace(/\/$/, '');
  return { provider: row.provider, mode, keyId: row.keyId, secret: decrypt(row.secretEnc), webhookSecret: row.webhookSecretEnc ? decrypt(row.webhookSecretEnc) : null, base };
}

/** The gateway that takes new payments, or null when online payment is off. */
export async function activeGateway(p: PTx): Promise<GatewayAccount | null> {
  const s = await p.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true } });
  if (!s?.paymentProvider) return null;
  const row = await p.platformGateway.findUnique({ where: { provider: s.paymentProvider } });
  return row ? toAccount(row) : null;
}

/** A saved gateway, active or not: payments on links made before a switch still arrive and still count. */
export async function gatewayAccount(p: PTx, provider: Provider): Promise<GatewayAccount | null> {
  const row = await p.platformGateway.findUnique({ where: { provider } });
  return row ? toAccount(row) : null;
}

async function send<T>(g: GatewayAccount, method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: unknown): Promise<{ ok: boolean; status: number; data: T & Record<string, unknown> }> {
  const res = await publicFetch(`${g.base}${path}`, { method, signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    .catch((e) => { throw new HttpException({ code: 'GATEWAY_UNREACHABLE', message: `${PROVIDER_INFO[g.provider].name} could not be reached: ${e instanceof Error ? e.message : e}` }, 502); });
  return { ok: res.ok, status: res.status, data: (await res.json().catch(() => ({}))) as T & Record<string, unknown> };
}
const refused = (g: GatewayAccount, why: string) => new HttpException({ code: 'GATEWAY_REFUSED', message: `${PROVIDER_INFO[g.provider].name} refused this: ${why}` }, 502);
const sameHex = (a: string, b: string | undefined) => { const x = Buffer.from(a), y = Buffer.from(b ?? ''); return x.length === y.length && timingSafeEqual(x, y); };
const header = (h: Record<string, string | string[] | undefined>, k: string) => { const v = h[k]; return Array.isArray(v) ? v[0] : v; };

interface Adapter {
  createLink(g: GatewayAccount, r: LinkRequest): Promise<{ id: string; url: string }>;
  /** Signature over the exact bytes received. */
  verify(g: GatewayAccount, raw: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  read(body: unknown): WebhookEvent;
  /** A harmless call that only succeeds with the right keys. */
  test(g: GatewayAccount): Promise<void>;
}

const razorpay: Adapter = {
  async createLink(g, r) {
    const auth = { Authorization: `Basic ${Buffer.from(`${g.keyId}:${g.secret}`).toString('base64')}` };
    const out = await send<{ id?: string; short_url?: string; error?: { description?: string } }>(g, 'POST', '/v1/payment_links', auth, {
      amount: r.amountPaise, currency: 'INR', accept_partial: false, description: r.description.slice(0, 2048), reference_id: `${r.reference}-${Date.now().toString(36)}`.slice(0, 40),
      expire_by: Math.floor(r.expiresAt.getTime() / 1000),
      customer: { name: r.customer.name, ...(r.customer.email ? { email: r.customer.email } : {}), ...(r.customer.phone ? { contact: r.customer.phone } : {}) },
      notify: { sms: false, email: false }, reminder_enable: false, notes: { ubos_order_id: r.orderId, order: r.reference },
      callback_url: r.callbackUrl, callback_method: 'get',
    });
    if (!out.ok || !out.data.id || !out.data.short_url) throw refused(g, out.data.error?.description ?? `HTTP ${out.status}`);
    return { id: out.data.id, url: out.data.short_url };
  },
  verify(g, raw, headers) {
    if (!g.webhookSecret) return false;
    return sameHex(createHmac('sha256', g.webhookSecret).update(raw).digest('hex'), header(headers, 'x-razorpay-signature'));
  },
  read(body) {
    const b = body as { event?: string; payload?: { payment_link?: { entity?: { id?: string } }; payment?: { entity?: { id?: string; amount?: number; currency?: string; status?: string } } } };
    const linkId = b.payload?.payment_link?.entity?.id;
    if (!linkId) return { kind: 'ignored' };
    if (b.event === 'payment_link.expired' || b.event === 'payment_link.cancelled') return { kind: 'closed', linkId };
    const pay = b.payload?.payment?.entity;
    if (b.event !== 'payment_link.paid' || !pay?.id || typeof pay.amount !== 'number') return { kind: 'ignored' };
    return { kind: 'paid', linkId, paymentRef: pay.id, amountPaise: pay.amount, currency: pay.currency ?? 'INR' };
  },
  async test(g) {
    const out = await send<{ error?: { description?: string } }>(g, 'GET', '/v1/payment_links?count=1', { Authorization: `Basic ${Buffer.from(`${g.keyId}:${g.secret}`).toString('base64')}` });
    if (!out.ok) throw refused(g, out.data.error?.description ?? `HTTP ${out.status}`);
  },
};

const CF_VERSION = '2025-01-01';
const cashfree: Adapter = {
  async createLink(g, r) {
    if (!r.customer.phone) throw new HttpException({ code: 'PHONE_NEEDED', message: 'Cashfree needs a mobile number. Add one to your profile, then pay again.' }, 400);
    const id = `${r.reference}-${Date.now().toString(36)}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 50);
    const out = await send<{ link_url?: string; link_id?: string; message?: string }>(g, 'POST', '/pg/links', { 'x-client-id': g.keyId, 'x-client-secret': g.secret, 'x-api-version': CF_VERSION, 'x-idempotency-key': cryptoUuid() }, {
      link_id: id, link_amount: r.amountPaise / 100, link_currency: 'INR', link_purpose: r.description.slice(0, 500), link_partial_payments: false,
      link_expiry_time: r.expiresAt.toISOString(), link_notify: { send_sms: false, send_email: false }, link_auto_reminders: false,
      customer_details: { customer_phone: r.customer.phone.replace(/^\+91/, '').replace(/\D/g, '').slice(-10), customer_name: r.customer.name, ...(r.customer.email ? { customer_email: r.customer.email } : {}) },
      link_meta: { return_url: r.callbackUrl, notify_url: r.notifyUrl }, link_notes: { ubos_order_id: r.orderId, order: r.reference },
    });
    if (!out.ok || !out.data.link_url) throw refused(g, out.data.message ?? `HTTP ${out.status}`);
    return { id: out.data.link_id ?? id, url: out.data.link_url };
  },
  verify(g, raw, headers) {
    const ts = header(headers, 'x-webhook-timestamp');
    if (!ts) return false;
    const want = createHmac('sha256', g.secret).update(ts + raw.toString('utf8')).digest('base64');
    return sameHex(want, header(headers, 'x-webhook-signature'));
  },
  read(body) {
    const b = body as { type?: string; data?: { link_id?: string; link_status?: string; link_currency?: string; link_amount_paid?: string | number; cf_link_id?: string | number; order?: { order_id?: string; transaction_id?: string | number; transaction_status?: string } } };
    const d = b.data;
    if (b.type !== 'PAYMENT_LINK_EVENT' || !d?.link_id) return { kind: 'ignored' };
    if (d.link_status === 'EXPIRED' || d.link_status === 'CANCELLED') return { kind: 'closed', linkId: d.link_id };
    if (d.link_status !== 'PAID') return { kind: 'ignored' };
    const paid = Math.round(Number(d.link_amount_paid) * 100);
    if (!Number.isFinite(paid)) return { kind: 'ignored' };
    return { kind: 'paid', linkId: d.link_id, paymentRef: `cf_${d.order?.transaction_id ?? d.order?.order_id ?? d.cf_link_id ?? d.link_id}`, amountPaise: paid, currency: d.link_currency ?? 'INR' };
  },
  async test(g) {
    // Asking for a link that does not exist: wrong keys answer 401, right keys answer 404.
    const out = await send<{ message?: string }>(g, 'GET', '/pg/links/ubos-connection-check', { 'x-client-id': g.keyId, 'x-client-secret': g.secret, 'x-api-version': CF_VERSION });
    if (out.status === 401 || out.status === 403) throw refused(g, out.data.message ?? 'the App ID or secret key is wrong');
    if (!out.ok && out.status !== 404) throw refused(g, out.data.message ?? `HTTP ${out.status}`);
  },
};

function cryptoUuid() { return globalThis.crypto.randomUUID(); }

export const ADAPTERS: Record<Provider, Adapter> = { razorpay, cashfree };
