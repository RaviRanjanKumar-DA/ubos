import { RazorpayWebhooks } from './finance/payment-links';
import { checkHuman } from '../common/bot-guard';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '../http/exceptions';
import { sameHash } from '../auth/crypto';
import { z } from 'zod';
import { licensed } from '../common/auth-for';
import { DUPLICATE_MODES, normalizeMobile, type ApiScope, type DuplicateMode, LIVE_TENANT_STATUSES } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { linkVisitor } from '../common/tracking';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { activity, applyStageChange } from '../common/lead-ops';
import { asTenant, IntakeService, rateLimit, readConfig, sha256 } from './integration-runtime';
import { CALL_PROVIDERS, CallingService } from './calling/calling.service';
import { WhatsAppService } from './whatsapp/whatsapp.service';
import { MessagingService } from './messaging/messaging.service';
import { privacySettings, recordConsent } from '../common/consent';
import { landingVariants } from './marketing/ab';
import { controller, header, param, query } from '../http/router';
import { noteMeeting } from './recordings/recording-core';
import { answerZoomCheck, verifyZoom, type ZoomEvent } from './recordings/zoom';

const CATALOGUE_NAMES: Record<string, string> = {}; // filled by IntegrationsController at startup (display names for "via")
export const registerIntegrationNames = (names: Record<string, string>) => Object.assign(CATALOGUE_NAMES, names);

const safeEq = sameHash;
const pickHeaders = (h: Record<string, unknown>) => Object.fromEntries(['content-type', 'user-agent', 'x-forwarded-for', 'idempotency-key'].filter((k) => h[k]).map((k) => [k, String(h[k]).slice(0, 200)]));

/**
 * Inbound webhooks for lead sources: POST /hooks/<org>/<integration>/<secret token>. The body is mapped with the
 * integration's saved field mapping and duplicate rule. Responds 200 with one result per record.
 */
export class HooksController {
  constructor(private db: DbService, private intake: IntakeService, private calling: CallingService, private wa: WhatsAppService, private messaging: MessagingService, private razorpay: RazorpayWebhooks) {}

  /** Meta's webhook check: echoes hub.challenge when the verify token is this integration's token. */
  verify(slug: string, key: string, token: string, vt?: string, challenge?: string) {
    return asTenant(this.db, slug, async () => {
      const conn = await this.db.tenant((tx) => tx.integrationConnection.findFirst({ where: { key, workspaceId: null } }));
      const cfg = readConfig(conn?.configEncrypted);
      if (!cfg.webhookToken || !safeEq(cfg.webhookToken, token) || !vt || !safeEq(cfg.webhookToken, vt)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      return challenge ?? '';
    });
  }

  receive(slug: string, key: string, token: string, body: unknown, headers: Record<string, unknown>, req: unknown) {
    return asTenant(this.db, slug, async (t) => {
      rateLimit(`hook:${t.id}:${key}`, key === 'whatsapp' ? 6000 : 300); // a bulk message brings three delivery reports for each person
      const conn = await this.db.tenant((tx) => tx.integrationConnection.findFirst({ where: { key, workspaceId: null } }));
      const cfg = readConfig(conn?.configEncrypted);
      // Wrong or unknown token: answer like an unknown address, never say which part was wrong.
      if (!conn || !cfg.webhookToken || !safeEq(cfg.webhookToken, token)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      if (conn.status !== 'active') throw new ForbiddenException({ code: 'INTEGRATION_INACTIVE', message: 'This integration is switched off in UBOS' });
      // Google Ads sends the key typed in its lead form; it must match the one saved in UBOS.
      if (key === 'google_ads' && (!cfg.values.googleKey || !body || typeof body !== 'object' || !safeEq(String((body as Record<string, unknown>).google_key ?? ''), cfg.values.googleKey))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      // WhatsApp sends chats and delivery statuses, signed by Meta: its own pipeline.
      if (key === 'whatsapp') {
        if (!this.wa.verifySignature(cfg, (req as { rawBody?: Buffer }).rawBody, headers['x-hub-signature-256'] as string | undefined)) throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
        return this.wa.receive(t.id, cfg, body);
      }
      if (key === 'razorpay') {
        if (!this.razorpay.verify(cfg, (req as { rawBody?: Buffer }).rawBody, headers['x-razorpay-signature'] as string | undefined)) throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
        const out = await this.razorpay.receive(body as never);
        await this.db.tenant((tx) => tx.integrationConnection.update({ where: { id: conn.id }, data: { lastEventAt: new Date() } }));
        return out;
      }
      // Zoom tells that a class has been recorded (8.16), signed with the app's Secret Token.
      if (key === 'zoom') {
        const e = (body ?? {}) as ZoomEvent;
        if (e.event === 'endpoint.url_validation') {
          const answer = answerZoomCheck(cfg, e.payload?.plainToken);
          if (!answer) throw new BadRequestException({ code: 'BAD_TOKEN', message: 'This check cannot be answered' });
          return answer;
        }
        if (!verifyZoom(cfg, (req as { rawBody?: Buffer }).rawBody, headers['x-zm-request-timestamp'] as string | undefined, headers['x-zm-signature'] as string | undefined)) throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
        return this.db.tenant(async (tx) => {
          await tx.integrationConnection.update({ where: { id: conn.id }, data: { lastEventAt: new Date() } });
          if (e.event !== 'recording.completed' || !e.payload?.object) return { ok: true, ignored: true };
          return { ok: true, ...(await noteMeeting(tx, e.payload.object, e.download_token?.slice(0, 4000) ?? null)) };
        });
      }
      const records = this.intake.records(body);
      // SMS gateways post delivery reports here.
      if (key === 'sms_dlt') return this.messaging.deliveryReport(t.id, records);
      if (!records.length) throw new BadRequestException({ code: 'EMPTY', message: 'Send the lead as a JSON object (or an array of objects)' });
      if (records.length > 100) throw new BadRequestException({ code: 'TOO_MANY', message: 'At most 100 records per call' });
      const results = [];
      // Cloud-calling providers send calls, not enquiries: they go through the call pipeline.
      if (CALL_PROVIDERS.has(key)) {
        for (const r of records) results.push(await this.calling.ingestCloud(t.id, key, cfg, r));
        await this.db.tenant((tx) => tx.integrationConnection.update({ where: { id: conn.id }, data: { lastEventAt: new Date() } }));
        return { ok: results.every((r) => r.status !== 'rejected'), results };
      }
      for (const r of records) {
        const out = await this.intake.viaMapping(t.id, key, CATALOGUE_NAMES[key] ?? key, cfg, r, this.intake.externalIdOf(r, headers['idempotency-key'] as string), pickHeaders(headers));
        results.push({ outcome: out.outcome, leadId: out.leadId, errors: out.errors, ...('duplicate' in out && out.duplicate ? { duplicate: true } : {}) });
      }
      await this.db.tenant((tx) => tx.integrationConnection.update({ where: { id: conn.id }, data: { lastEventAt: new Date() } }));
      return { ok: results.every((r) => r.outcome !== 'rejected'), results };
    });
  }
}

/** Routes of HooksController (Express). */
export const HooksRoutes = controller({ prefix: 'hooks', create: (get) => new HooksController(get(DbService), get(IntakeService), get(CallingService), get(WhatsAppService), get(MessagingService), get(RazorpayWebhooks)) }, (r, c) => {
  r.get(':slug/:key/:token', {}, (req) => (CALL_PROVIDERS.has(param(req, 'key')) // CallerDesk can send its call reports as GET
    ? c.receive(param(req, 'slug'), param(req, 'key'), param(req, 'token'), { ...req.query }, header(req), req)
    : c.verify(param(req, 'slug'), param(req, 'key'), param(req, 'token'), query(req, 'hub.verify_token'), query(req, 'hub.challenge'))));
  r.post(':slug/:key/:token', { status: 200 }, (req) => c.receive(param(req, 'slug'), param(req, 'key'), param(req, 'token'), req.body, header(req), req));
});

/** Hosted web forms: the page reads the form, the visitor submits it. No sign-in; spam is limited by IP and a honeypot. */
export class PublicFormsController {
  constructor(private db: DbService, private intake: IntakeService) {}

  form(slug: string, formSlug: string) {
    return asTenant(this.db, slug, async (t) => {
      const f = await this.db.tenant((tx) => tx.leadForm.findFirst({ where: { slug: formSlug, isArchived: false } }));
      if (!f || !f.isActive) throw new NotFoundException({ code: 'FORM_NOT_FOUND', message: 'This form is not available' });
      const defs = await this.db.tenant((tx) => tx.leadField.findMany({ where: { workspaceId: f.workspaceId, isArchived: false } }));
      const fields = (f.fields as { target: string; label: string; required: boolean; placeholder?: string }[]).map((x) => {
        const cf = x.target.startsWith('cf:') ? defs.find((d) => d.key === x.target.slice(3)) : null;
        const type = cf ? cf.type : x.target === 'mobile' ? 'phone' : x.target === 'email' ? 'email' : x.target === 'remark' ? 'textarea' : 'text';
        return { name: x.target, label: x.label, required: x.required, placeholder: x.placeholder ?? '', type, options: cf?.options ?? [] };
      });
      const p = await this.db.tenant((tx) => privacySettings(tx));
      const privacy = { required: p.requireFormConsent, text: p.noticeText, url: p.noticeUrl, version: p.noticeVersion, grievance: p.grievanceName ? { name: p.grievanceName, email: p.grievanceEmail, phone: p.grievancePhone } : null };
      return { organization: t.name, title: f.title, description: f.description, fields, submitLabel: f.submitLabel, color: f.color, privacy };
    });
  }

  submit(slug: string, formSlug: string, body: Record<string, unknown>, ip: string, headers: Record<string, unknown>) {
    return asTenant(this.db, slug, async (t) => {
      rateLimit(`form:${t.id}:${ip}`, 10);
      const f = await this.db.tenant((tx) => tx.leadForm.findFirst({ where: { slug: formSlug, isArchived: false } }));
      if (!f || !f.isActive) throw new NotFoundException({ code: 'FORM_NOT_FOUND', message: 'This form is not available' });
      const thanks = { ok: true, message: f.thankYou, redirectUrl: f.redirectUrl && /^https?:\/\//i.test(f.redirectUrl) ? f.redirectUrl : null };
      if ((await checkHuman(body, ip, `form:${t.id}`, { tokenOptional: true })) === 'bot') return thanks; // hidden box filled or sent too fast: a bot, pretend success
      const def = f.fields as { target: string; label: string; required: boolean }[];
      const missing = def.filter((x) => x.required && (body?.[x.target] === undefined || String(body[x.target]).trim() === '')).map((x) => x.label);
      if (missing.length) throw new BadRequestException({ code: 'REQUIRED', message: `Please fill ${missing.join(', ')}` });
      const p = await this.db.tenant((tx) => privacySettings(tx));
      const agreed = body?._consent === true || body?._consent === 'true' || body?._consent === 'on';
      if (p.requireFormConsent && !agreed) throw new BadRequestException({ code: 'CONSENT_REQUIRED', message: 'Please tick the box to agree to the privacy notice' });
      const val = (k: string) => (body?.[k] === undefined || body[k] === null ? null : Array.isArray(body[k]) ? (body[k] as unknown[]) : String(body[k]).trim().slice(0, 2000));
      const customFields: Record<string, unknown> = {};
      for (const x of def) if (x.target.startsWith('cf:') && val(x.target) !== null && val(x.target) !== '') customFields[x.target.slice(3)] = val(x.target);
      // Where the person came from (UTM tags, ad click ids, referrer, the landing page) is kept on the lead's first remark.
      const utm = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'referrer', 'landing_page'].map((k) => (body?.[k] ? `${k}=${String(body[k]).replace(/\s+/g, ' ').slice(0, 160)}` : '')).filter(Boolean).join(' ');
      const remark = [val('remark') as string | null, utm || null].filter(Boolean).join('\n') || null;
      const out = await this.intake.process({
        tenantId: t.id, integrationKey: `form:${f.slug}`, workspaceId: f.workspaceId, mode: (f.duplicateMode in DUPLICATE_MODES ? f.duplicateMode : 'add_remark') as DuplicateMode,
        via: `web form “${f.name}”`, record: body ?? {}, externalId: null, headers: pickHeaders(headers),
        input: { name: val('name') as string, mobile: val('mobile') as string, email: val('email') as string, city: val('city') as string, remark, customFields, source: f.source },
      });
      if (out.outcome === 'rejected') throw new BadRequestException({ code: 'INVALID', message: out.errors.join('. ') });
      await this.db.tenant(async (tx) => {
        await tx.leadForm.update({ where: { id: f.id }, data: { submissions: { increment: 1 } } });
        await linkVisitor(tx, body?._vid, out.leadId, out.customerId, `web form “${f.name}”`); // 6.4: pages seen before the form
        // Sent from a landing page: count the enquiry there too (only a published page that uses this form).
        if (typeof body?._lp === 'string' && /^[a-z0-9-]{1,60}$/.test(body._lp)) {
          const lp = await tx.landingPage.findFirst({ where: { slug: body._lp, isPublished: true, isArchived: false, workspaceId: f.workspaceId }, select: { id: true, blocks: true, abActive: true, abVariants: true } });
          const v = typeof body?._lpv === 'string' && /^[B-D]$/.test(body._lpv) ? body._lpv : 'A';
          const shown = v === 'A' ? lp?.blocks : landingVariants(lp?.abVariants).find((x) => x.key === v)?.blocks;
          if (lp && shown && JSON.stringify(shown).includes(`"formSlug":"${f.slug}"`)) {
            await tx.landingPage.update({ where: { id: lp.id }, data: { submissions: { increment: 1 } } });
            // 7.1: count the enquiry for the version the visitor saw while a test runs.
            if (lp.abActive) await tx.landingVariantStat.upsert({ where: { pageId_variant: { pageId: lp.id, variant: v } }, create: { tenantId: t.id, pageId: lp.id, variant: v, submissions: 1 }, update: { submissions: { increment: 1 } } });
          }
        }
        // DPDP: keep proof of what the person agreed to, with which notice version, from where.
        if (agreed && out.customerId) {
          const proof = { customerId: out.customerId, source: 'web_form', purpose: 'Web form ' + f.name, noticeVersion: p.noticeVersion, ip, userAgent: String(headers['user-agent'] ?? '') };
          await recordConsent(tx, { ...proof, channel: 'processing', granted: true });
          if (body?._marketing === true || body?._marketing === 'true' || body?._marketing === 'on') await recordConsent(tx, { ...proof, channel: 'marketing', granted: true });
        }
      });
      return thanks;
    });
  }
}

/** Routes of PublicFormsController (Express). */
export const PublicFormsRoutes = controller({ prefix: 'public/forms', create: (get) => new PublicFormsController(get(DbService), get(IntakeService)) }, (r, c) => {
  r.get(':slug/:form', {}, (req) => c.form(param(req, 'slug'), param(req, 'form')));
  r.post(':slug/:form', { status: 200 }, (req) => c.submit(param(req, 'slug'), param(req, 'form'), req.body, req.ip as string, header(req)));
});

interface KeyCtx { id: string; tenantId: string; workspaceId: string | null; scopes: string[]; createdById: string }

const PublicLead = z.object({
  workspaceId: z.string().uuid().optional(), name: z.string().trim().min(1).max(120), mobile: z.string().max(30).optional(), email: z.string().max(160).optional(),
  city: z.string().max(80).optional(), source: z.string().max(40).default('api'), remark: z.string().max(4000).optional(),
  customFields: z.record(z.string(), z.unknown()).optional(), duplicateMode: z.enum(Object.keys(DUPLICATE_MODES) as [DuplicateMode, ...DuplicateMode[]]).default('add_remark'),
});
const PublicPatch = z.object({ status: z.string().max(40).nullable().optional(), stageId: z.string().uuid().optional(), lostReason: z.string().max(80).optional(), remark: z.string().trim().min(1).max(4000).optional() });
const ListQuery = z.object({ updatedSince: z.coerce.date().optional(), limit: z.coerce.number().int().min(1).max(200).default(50), workspaceId: z.string().uuid().optional() });

/**
 * Public REST API for other systems: `Authorization: Bearer ubos_…` (an organization API key with scopes).
 * Keys limited to one business line only see and create leads there. 120 requests a minute per key.
 */
export class PublicApiController {
  constructor(private db: DbService, private intake: IntakeService) {}

  me(authz: string) {
    return this.withKey(authz, null, async (k) => ({ organization: ctx().tenant!.name, key: { id: k.id, scopes: k.scopes, workspaceId: k.workspaceId } }));
  }

  workspaces(authz: string) {
    return this.withKey(authz, 'meta:read', (k) => this.db.tenant(async (tx) => {
      const ws = await tx.workspace.findMany({ where: { isArchived: false, ...(k.workspaceId ? { id: k.workspaceId } : {}) }, include: { pipelines: { include: { stages: { orderBy: { position: 'asc' } } } }, fields: { where: { isArchived: false } }, options: { where: { isArchived: false } } } });
      return ws.map((w) => ({
        id: w.id, name: w.name,
        stages: w.pipelines.flatMap((p) => p.stages.map((s) => ({ id: s.id, name: s.name, pipeline: p.name, isWon: s.isWon, isLost: s.isLost }))),
        sources: w.options.filter((o) => o.kind === 'lead_source').map((o) => ({ value: o.value, label: o.label })),
        statuses: w.options.filter((o) => o.kind === 'lead_status').map((o) => ({ value: o.value, label: o.label })),
        lostReasons: w.options.filter((o) => o.kind === 'lost_reason').map((o) => ({ value: o.value, label: o.label })),
        fields: w.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options, required: f.required })),
      }));
    }));
  }

  createLead(authz: string, idem: string | undefined, body: unknown) {
    return this.withKey(authz, 'leads:write', async (k) => {
      const input = parse(PublicLead, body);
      const ws = k.workspaceId ?? input.workspaceId;
      if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Send workspaceId (see GET /public/v1/workspaces)' });
      if (k.workspaceId && input.workspaceId && input.workspaceId !== k.workspaceId) throw new ForbiddenException({ code: 'WORKSPACE_FORBIDDEN', message: 'This key is limited to another business line' });
      if (!(await this.db.tenant((tx) => tx.workspace.findFirst({ where: { id: ws, isArchived: false } })))) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Unknown business line' });
      const out = await this.intake.process({
        tenantId: k.tenantId, integrationKey: 'api', workspaceId: ws, mode: input.duplicateMode, via: 'API', record: input as unknown as Record<string, unknown>,
        externalId: idem ? `${k.id}:${idem}`.slice(0, 120) : null,
        input: { name: input.name, mobile: input.mobile, email: input.email, city: input.city, remark: input.remark, customFields: input.customFields, source: input.source },
      });
      if (out.outcome === 'rejected') throw new BadRequestException({ code: 'INVALID_LEAD', message: out.errors.join('. '), details: out.errors });
      return { outcome: out.outcome, leadId: out.leadId, customerId: out.customerId, duplicate: !!('duplicate' in out && out.duplicate) };
    });
  }

  leads(authz: string, query: unknown) {
    return this.withKey(authz, 'leads:read', (k) => this.db.tenant(async (tx) => {
      const q = parse(ListQuery, query);
      if (k.workspaceId && q.workspaceId && q.workspaceId !== k.workspaceId) throw new ForbiddenException({ code: 'WORKSPACE_FORBIDDEN', message: 'This key is limited to another business line' });
      const ws = k.workspaceId ?? q.workspaceId;
      const rows = await tx.lead.findMany({
        where: { deletedAt: null, ...(ws ? { workspaceId: ws } : {}), ...(q.updatedSince ? { updatedAt: { gt: q.updatedSince } } : {}) },
        orderBy: { updatedAt: 'asc' }, take: q.limit, include: { customer: true },
      });
      return { items: await this.shape(tx, rows), nextUpdatedSince: rows.length ? rows[rows.length - 1].updatedAt : q.updatedSince ?? null };
    }));
  }

  lead(authz: string, id: string) {
    return this.withKey(authz, 'leads:read', (k) => this.db.tenant(async (tx) => {
      const l = await tx.lead.findFirst({ where: { id, deletedAt: null, ...(k.workspaceId ? { workspaceId: k.workspaceId } : {}) }, include: { customer: true } });
      if (!l) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const [shaped] = await this.shape(tx, [l]);
      const acts = await tx.leadActivity.findMany({ where: { leadId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { type: true, remark: true, disposition: true, createdAt: true } });
      return { ...shaped, activities: acts };
    }));
  }

  update(authz: string, id: string, body: unknown) {
    return this.withKey(authz, 'leads:write', (k) => this.db.tenant(async (tx) => {
      const input = parse(PublicPatch, body);
      const l = await tx.lead.findFirst({ where: { id, deletedAt: null, ...(k.workspaceId ? { workspaceId: k.workspaceId } : {}) } });
      if (!l) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const actor = l.ownerId ?? k.createdById;
      if (input.status !== undefined) {
        if (input.status && !(await tx.workspaceOption.findFirst({ where: { workspaceId: l.workspaceId, kind: 'lead_status', value: input.status, isArchived: false } }))) throw new BadRequestException({ code: 'INVALID_STATUS', message: 'Unknown status (see GET /public/v1/workspaces)' });
        await tx.lead.update({ where: { id }, data: { status: input.status } });
        await tx.leadActivity.create({ data: activity(l, null, { type: 'status', data: { from: l.status, to: input.status, via: 'API' } }) });
      }
      if (input.stageId) {
        const stage = await tx.leadStage.findFirst({ where: { id: input.stageId, pipelineId: l.pipelineId } });
        if (!stage) throw new BadRequestException({ code: 'INVALID_STAGE', message: 'Unknown stage for this lead' });
        const fresh = await tx.lead.findUniqueOrThrow({ where: { id } });
        const refused = await applyStageChange(tx, fresh, stage, actor, input.lostReason);
        if (refused) throw new BadRequestException({ code: 'STAGE_RULE', message: refused });
      }
      if (input.remark) {
        await tx.leadActivity.create({ data: activity(l, null, { type: 'remark', remark: input.remark, data: { via: 'API' } }) });
        await tx.lead.update({ where: { id }, data: { lastActivityAt: new Date() } });
      }
      await this.db.audit(tx, { workspaceId: l.workspaceId, actorType: 'api_key', actorId: k.id, entity: 'lead', entityId: id, action: 'lead.updated_by_api', newValue: input });
      const [shaped] = await this.shape(tx, [await tx.lead.findUniqueOrThrow({ where: { id }, include: { customer: true } })]);
      return shaped;
    }));
  }

  customers(authz: string, mobile?: string, email?: string) {
    return this.withKey(authz, 'customers:read', (k) => this.db.tenant(async (tx) => {
      const m = mobile ? normalizeMobile(mobile) : null;
      if (!m && !email) throw new BadRequestException({ code: 'QUERY_REQUIRED', message: 'Search by mobile or email' });
      const rows = await tx.customer.findMany({
        // A key limited to one business line finds only the customers who have a lead there.
        where: { mergedIntoId: null, erasedAt: null, ...(k.workspaceId ? { leads: { some: { workspaceId: k.workspaceId, deletedAt: null } } } : {}), OR: [...(m ? [{ mobile: m }, { alternateMobiles: { has: m } }] : []), ...(email ? [{ email: { equals: email, mode: 'insensitive' as const } }, { alternateEmails: { has: email.toLowerCase() } }] : [])] },
        take: 10,
      });
      return rows.map((c) => ({ id: c.id, code: c.code, name: c.name, mobile: c.mobile, email: c.email, city: c.city, createdAt: c.createdAt }));
    }));
  }

  private async shape(tx: Parameters<Parameters<DbService['tenant']>[0]>[0], rows: { id: string; workspaceId: string; stageId: string; status: string | null; source: string; ownerId: string | null; customFields: unknown; createdAt: Date; updatedAt: Date; rating: number | null; customer: { id: string; code: string; name: string; mobile: string | null; email: string | null; city: string | null } }[]) {
    const stages = new Map((await tx.leadStage.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.stageId))] } } })).map((s) => [s.id, s]));
    const owners = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.ownerId).filter(Boolean) as string[] } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
    return rows.map((r) => ({
      id: r.id, workspaceId: r.workspaceId, customer: { id: r.customer.id, code: r.customer.code, name: r.customer.name, mobile: r.customer.mobile, email: r.customer.email, city: r.customer.city },
      stage: { id: r.stageId, name: stages.get(r.stageId)?.name ?? null, isWon: !!stages.get(r.stageId)?.isWon, isLost: !!stages.get(r.stageId)?.isLost },
      status: r.status, source: r.source, owner: r.ownerId ? owners.get(r.ownerId) ?? null : null, customFields: r.customFields ?? {}, rating: r.rating,
      createdAt: r.createdAt, updatedAt: r.updatedAt,
    }));
  }

  /** Finds the key (hash lookup across organizations), checks scope and expiry, then runs as its organization. */
  private async withKey<T>(authz: string | undefined, scope: ApiScope | null, fn: (k: KeyCtx) => Promise<T>): Promise<T> {
    const raw = authz?.match(/^Bearer\s+(ubos_[A-Za-z0-9_-]{20,})$/)?.[1];
    if (!raw) throw new UnauthorizedException({ code: 'API_KEY_REQUIRED', message: 'Send Authorization: Bearer <API key>' });
    const key = await this.db.platform.apiKey.findUnique({ where: { keyHash: sha256(raw) } });
    if (!key || key.revokedAt || (key.expiresAt && key.expiresAt < new Date())) throw new UnauthorizedException({ code: 'API_KEY_INVALID', message: 'This API key is not valid' });
    const t = await this.db.platform.tenant.findUnique({ where: { id: key.tenantId } });
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) throw new UnauthorizedException({ code: 'API_KEY_INVALID', message: 'This API key is not valid' });
    ctx().tenant = { id: t.id, slug: t.slug, name: t.name, status: t.status };
    rateLimit(`key:${key.id}`, 120);
    // A marketplace app's key (7.4) works only while the app is installed, switched on and not suspended by UBOS.
    if (key.appInstallId) {
      const inst = await this.db.platform.appInstall.findFirst({ where: { id: key.appInstallId, tenantId: key.tenantId }, select: { status: true, appId: true } });
      const app = inst ? await this.db.platform.marketApp.findUnique({ where: { id: inst.appId }, select: { status: true } }) : null;
      if (!inst || inst.status !== 'active' || !app || app.status === 'suspended') throw new ForbiddenException({ code: 'APP_DISABLED', message: 'This app is switched off in this organization' });
    } else if (!(await licensed(this.db, 'module.integrations'))) {
      throw new ForbiddenException({ code: 'PLAN_UPGRADE_REQUIRED', message: 'API keys are not part of this organization’s licence' });
    }
    if (scope && !key.scopes.includes(scope)) throw new ForbiddenException({ code: 'SCOPE_MISSING', message: `This key does not have the ${scope} scope` });
    if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) await this.db.platform.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
    return fn({ id: key.id, tenantId: key.tenantId, workspaceId: key.workspaceId, scopes: key.scopes, createdById: key.createdById });
  }
}

/** Routes of PublicApiController (Express). */
export const PublicApiRoutes = controller({ prefix: 'public/v1', create: (get) => new PublicApiController(get(DbService), get(IntakeService)) }, (r, c) => {
  r.get('me', {}, (req) => c.me(header(req, 'authorization')));
  r.get('workspaces', {}, (req) => c.workspaces(header(req, 'authorization')));
  r.post('leads', {}, (req) => c.createLead(header(req, 'authorization'), header(req, 'idempotency-key'), req.body));
  r.get('leads', {}, (req) => c.leads(header(req, 'authorization'), query(req)));
  r.get('leads/:id', {}, (req) => c.lead(header(req, 'authorization'), param(req, 'id')));
  r.patch('leads/:id', {}, (req) => c.update(header(req, 'authorization'), param(req, 'id'), req.body));
  r.get('customers', {}, (req) => c.customers(header(req, 'authorization'), query(req, 'mobile'), query(req, 'email')));
});
