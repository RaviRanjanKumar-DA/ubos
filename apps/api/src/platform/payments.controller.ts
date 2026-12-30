import type { Request } from 'express';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import { MAX_OFFER_PCT, OFFER_CODE_RE } from '@ubos/shared';
import { BadRequestException, ConflictException, NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { encrypt } from '../auth/crypto';
import { isDevMode } from '../common/env';
import { normalizeIp } from '../auth/ip';
import { rateLimit } from '../modules/integration-runtime';
import { apiBase } from '../modules/connected/providers';
import { PlatformGuard } from './console-guard';
import { ADAPTERS, PROVIDER_INFO, PROVIDERS, gatewayAccount, isProvider, type Provider } from './gateways';
import { priceCart, quoteView, receiveGatewayWebhook } from './checkout';

const providerParam = (v: unknown): Provider => { if (!isProvider(v)) throw new NotFoundException({ code: 'UNKNOWN_GATEWAY', message: 'Unknown payment gateway' }); return v; };
const webhookUrl = (p: Provider) => `${apiBase()}/public/v1/payments/${p}/webhook`;

const GatewayBody = z.object({
  mode: z.enum(['test', 'live']),
  keyId: z.string().trim().min(6).max(80),
  secret: z.string().trim().max(300).optional(),
  webhookSecret: z.string().trim().max(300).optional(),
  apiBase: z.string().trim().url().max(200).optional(), // local test stand-in: development only
});
const ActiveBody = z.object({ provider: z.enum(PROVIDERS).nullable() });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date');
const OfferBody = z.object({
  code: z.string().trim().toUpperCase().regex(OFFER_CODE_RE, 'Use 3–30 letters, digits, - or _'),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['percent', 'amount']),
  value: z.number().int().min(1).max(10_000_000_00),
  productCodes: z.array(z.string().max(60)).max(20).default([]),
  cycles: z.array(z.enum(['quarterly', 'annual'])).max(2).default([]),
  tenantId: z.string().uuid().nullable().default(null),
  autoApply: z.boolean().default(false),
  minUsers: z.number().int().min(1).max(10_000).nullable().default(null),
  validUntil: day.nullable().default(null), // last day it works, in IST
  maxUses: z.number().int().min(1).max(1_000_000).nullable().default(null),
  isActive: z.boolean().default(true),
  note: z.string().trim().max(500).nullable().default(null),
}).refine((o) => o.kind !== 'percent' || o.value <= MAX_OFFER_PCT, { message: `A percent offer can be at most ${MAX_OFFER_PCT}%`, path: ['value'] })
  .refine((o) => !o.autoApply || !!o.tenantId, { message: 'Only an offer for one organization can apply on its own', path: ['autoApply'] });
const endOfIstDay = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

/** Owner panel: UBOS's payment gateways (keys stored encrypted, write-only) and special offers. */
export class PaymentsAdminController {
  constructor(private db: DbService) {}

  private audit(entity: string, entityId: string, action: string, oldValue: unknown, newValue: unknown) {
    return appendAudit(this.db.platform, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, oldValue: oldValue as never, newValue: newValue as never });
  }

  /** Every gateway UBOS can use, which ones are set up and which one takes payments. Secrets are never returned. */
  async gateways() {
    const p = this.db.platform;
    const [s, rows] = await Promise.all([p.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true } }), p.platformGateway.findMany()]);
    return {
      active: s?.paymentProvider ?? null,
      gateways: PROVIDERS.map((provider) => {
        const r = rows.find((x) => x.provider === provider);
        const info = PROVIDER_INFO[provider];
        return {
          provider, name: info.name, keyLabel: info.keyLabel, secretLabel: info.secretLabel, needsWebhookSecret: info.webhookSecret, keyHint: info.keyHint, events: info.events,
          webhookUrl: webhookUrl(provider), configured: !!r, mode: r?.mode ?? 'test', keyId: r?.keyId ?? '', hasSecret: !!r?.secretEnc, hasWebhookSecret: !!r?.webhookSecretEnc, updatedAt: r?.updatedAt ?? null,
        };
      }),
    };
  }

  /** Saves a gateway's keys. Blank secret fields keep the saved ones, so the owner never has to see them again. */
  async saveGateway(provider: Provider, body: unknown) {
    const input = parse(GatewayBody, body);
    const info = PROVIDER_INFO[provider];
    if (!info.keyPattern.test(input.keyId)) throw new BadRequestException({ code: 'BAD_KEY_ID', message: info.keyHint });
    if (provider === 'razorpay' && !input.keyId.startsWith(`rzp_${input.mode}_`)) throw new BadRequestException({ code: 'MODE_MISMATCH', message: `This is a ${input.keyId.startsWith('rzp_live_') ? 'live' : 'test'} key: choose that mode` });
    if (input.apiBase && !isDevMode()) throw new BadRequestException({ code: 'API_BASE_DEV_ONLY', message: 'A custom gateway address is only for local testing' });
    const p = this.db.platform;
    const old = await p.platformGateway.findUnique({ where: { provider } });
    if (!old && !input.secret) throw new BadRequestException({ code: 'SECRET_NEEDED', message: `Enter the ${info.secretLabel}` });
    if (info.webhookSecret && !old?.webhookSecretEnc && !input.webhookSecret) throw new BadRequestException({ code: 'WEBHOOK_SECRET_NEEDED', message: 'Enter the webhook secret (the same one you type in the gateway\'s webhook settings)' });
    // A new key ID with the old secret would never work: ask for both together.
    if (old && old.keyId !== input.keyId && !input.secret) throw new BadRequestException({ code: 'SECRET_NEEDED', message: `A new ${info.keyLabel} needs its ${info.secretLabel} too` });
    const data = {
      mode: input.mode, keyId: input.keyId, updatedAt: new Date(), apiBase: input.apiBase ?? null,
      ...(input.secret ? { secretEnc: encrypt(input.secret) } : {}),
      ...(input.webhookSecret ? { webhookSecretEnc: encrypt(input.webhookSecret) } : {}),
    };
    await p.platformGateway.upsert({ where: { provider }, create: { provider, ...data, secretEnc: data.secretEnc! }, update: data });
    await this.audit('platform_gateway', provider, 'platform.gateway_saved', old ? { mode: old.mode, keyId: old.keyId } : null, { mode: input.mode, keyId: input.keyId, secretChanged: !!input.secret, webhookSecretChanged: !!input.webhookSecret });
    return this.gateways();
  }

  /** Tries the saved keys against the gateway with a harmless call. */
  async testGateway(provider: Provider) {
    rateLimit(`gw-test:${ctx().platformUserId}`, 10);
    const g = await gatewayAccount(this.db.platform, provider);
    if (!g) throw new BadRequestException({ code: 'GATEWAY_NOT_SET', message: 'Save the keys first' });
    await ADAPTERS[provider].test(g);
    return { ok: true, mode: g.mode };
  }

  /** Chooses the gateway that takes new payments (null turns online payment off; bank transfer/UPI keep working). */
  async setActive(body: unknown) {
    const { provider } = parse(ActiveBody, body);
    const p = this.db.platform;
    if (provider) {
      const row = await p.platformGateway.findUnique({ where: { provider } });
      if (!row) throw new BadRequestException({ code: 'GATEWAY_NOT_SET', message: 'Save this gateway\'s keys first' });
      if (PROVIDER_INFO[provider].webhookSecret && !row.webhookSecretEnc) throw new BadRequestException({ code: 'WEBHOOK_SECRET_NEEDED', message: 'Add the webhook secret first, or payments will never be confirmed' });
    }
    const old = await p.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true } });
    await p.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', paymentProvider: provider }, update: { paymentProvider: provider, updatedAt: new Date() } });
    await this.audit('platform', 'default', 'platform.gateway_switched', { provider: old?.paymentProvider ?? null }, { provider });
    return this.gateways();
  }

  /** Removes a gateway's keys. The gateway in use cannot be removed: switch first. */
  async removeGateway(provider: Provider) {
    const p = this.db.platform;
    const s = await p.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true } });
    if (s?.paymentProvider === provider) throw new ConflictException({ code: 'GATEWAY_IN_USE', message: 'This gateway takes payments now. Switch to another one (or turn online payment off) first.' });
    const pending = await p.tenantOrder.count({ where: { gateway: provider, status: 'pending', paymentLinkExpiresAt: { gt: new Date() } } });
    if (pending) throw new ConflictException({ code: 'GATEWAY_HAS_OPEN_LINKS', message: `${pending} payment link(s) on this gateway are still open. Keep the keys until they expire (7 days), so those payments are still confirmed.` });
    await p.platformGateway.deleteMany({ where: { provider } });
    await this.audit('platform_gateway', provider, 'platform.gateway_removed', null, null);
    return this.gateways();
  }

  async offers() {
    const p = this.db.platform;
    const rows = await p.platformOffer.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
    const ids = [...new Set(rows.map((r) => r.tenantId).filter((x): x is string => !!x))];
    const tenants = new Map((await p.tenant.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
    return rows.map((r) => ({ ...r, tenantName: r.tenantId ? tenants.get(r.tenantId) ?? null : null }));
  }

  private async checkOffer(input: z.infer<typeof OfferBody>) {
    const p = this.db.platform;
    if (input.tenantId && !(await p.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } }))) throw new BadRequestException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
    if (input.productCodes.length) {
      const found = await p.platformProduct.count({ where: { code: { in: input.productCodes }, kind: 'licence' } });
      if (found !== new Set(input.productCodes).size) throw new BadRequestException({ code: 'UNKNOWN_PRODUCT', message: 'Choose licences from the price list' });
    }
    return { ...input, validUntil: input.validUntil ? endOfIstDay(input.validUntil) : null };
  }

  async createOffer(body: unknown) {
    const data = await this.checkOffer(parse(OfferBody, body));
    if (await this.db.platform.platformOffer.findUnique({ where: { code: data.code } })) throw new ConflictException({ code: 'OFFER_CODE_TAKEN', message: 'This code is already used by another offer' });
    const o = await this.db.platform.platformOffer.create({ data });
    await this.audit('platform_offer', o.id, 'platform.offer_created', null, data);
    return o;
  }

  async updateOffer(id: string, body: unknown) {
    const data = await this.checkOffer(parse(OfferBody, body));
    const p = this.db.platform;
    const old = await p.platformOffer.findUnique({ where: { id } });
    if (!old) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found' });
    if (data.code !== old.code && (await p.platformOffer.findUnique({ where: { code: data.code } }))) throw new ConflictException({ code: 'OFFER_CODE_TAKEN', message: 'This code is already used by another offer' });
    const o = await p.platformOffer.update({ where: { id }, data });
    await this.audit('platform_offer', id, 'platform.offer_updated', { ...old, usedCount: undefined }, data);
    return o;
  }
}

export const PaymentsAdminRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new PaymentsAdminController(get(DbService)) }, (r, c) => {
  r.get('payments/gateways', { console: 'gateway.view' }, () => c.gateways());
  r.put('payments/active', { console: 'gateway.manage' }, (req) => c.setActive(req.body));
  r.put('payments/gateways/:provider', { console: 'gateway.manage' }, (req) => c.saveGateway(providerParam(param(req, 'provider')), req.body));
  r.post('payments/gateways/:provider/test', { console: 'gateway.manage', status: 200 }, (req) => c.testGateway(providerParam(param(req, 'provider'))));
  r.delete('payments/gateways/:provider', { console: 'gateway.manage' }, (req) => c.removeGateway(providerParam(param(req, 'provider'))));
  r.get('offers', { console: 'offers.view' }, () => c.offers());
  r.post('offers', { console: 'offers.manage' }, (req) => c.createOffer(req.body));
  r.put('offers/:id', { console: 'offers.manage' }, (req) => c.updateOffer(param(req, 'id'), req.body));
});

const QuoteBody = z.object({
  productCode: z.string().max(60), users: z.number().int().min(1).max(10_000), cycle: z.enum(['quarterly', 'annual']).default('annual'),
  offerCode: z.string().trim().max(30).optional().nullable(),
});

/** Website checkout (no login): prices a plan for a visitor, with a public offer code. Organization-only offers never apply here. */
export class CheckoutController {
  constructor(private db: DbService) {}
  async quote(body: unknown, req: Request) {
    // Offer codes can be guessed one by one: keep the attempts per address low.
    rateLimit(`checkout-quote:${normalizeIp(req.ip) ?? 'unknown'}`, 30);
    const input = parse(QuoteBody, body);
    const product = await this.db.platform.platformProduct.findUnique({ where: { code: input.productCode } });
    if (!product || product.kind !== 'licence' || !product.isActive) throw new BadRequestException({ code: 'UNKNOWN_PRODUCT', message: 'Choose a plan from the price list' });
    if (product.planCode && !(await this.db.platform.plan.findFirst({ where: { code: product.planCode, isPublic: true }, select: { id: true } }))) throw new BadRequestException({ code: 'UNKNOWN_PRODUCT', message: 'Choose a plan from the price list' });
    const q = await priceCart(this.db.platform, { cycle: input.cycle, items: [{ productCode: product.code, quantity: input.users }], offerCode: input.offerCode ?? null }, null);
    const s = await this.db.platform.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true } });
    return { ...quoteView(q), onlinePay: !!s?.paymentProvider };
  }
}
export const CheckoutRoutes = controller({ prefix: 'public/v1/checkout', create: (get) => new CheckoutController(get(DbService)) }, (r, c) => {
  r.post('quote', { status: 200 }, (req) => c.quote(req.body, req));
});

/** Gateway webhooks. The old Razorpay address (/public/v1/razorpay) keeps working for accounts set up before the switch. */
export class GatewayWebhookController {
  constructor(private db: DbService) {}
  receive(provider: Provider, req: Request) {
    return receiveGatewayWebhook(this.db.platform, provider, (req as { rawBody?: Buffer }).rawBody, req.headers, req.body);
  }
}
export const GatewayWebhookRoutes = controller({ prefix: 'public/v1', create: (get) => new GatewayWebhookController(get(DbService)) }, (r, c) => {
  r.post('payments/:provider/webhook', { status: 200 }, (req) => c.receive(providerParam(param(req, 'provider')), req));
  r.post('razorpay', { status: 200 }, (req) => c.receive('razorpay', req));
});
