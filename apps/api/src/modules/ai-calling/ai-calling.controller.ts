import { randomBytes } from 'crypto';
import { z } from 'zod';
import { AI_CALL_LANGUAGES, AI_CALL_LIMITS, AI_CALL_TONES, AI_VOICES, aiCallerProblem, firstWords, normalizeMobile } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { BadRequestException, ForbiddenException, HttpException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { contact, fieldAccess } from '../../common/field-access';
import { isSandbox } from '../../common/sandbox-guard';
import { encrypt } from '../../auth/crypto';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { leadForNumber } from '../calling/call-pipeline';
import { controller, header, param, query, uuid } from '../../http/router';
import { bolna, ProviderError, type ProviderNumber } from './bolna';
import { account, callFacts, syncCaller, tokenOk, type AiCaller } from './ai-caller-core';

const oneOf = <T extends object>(o: T) => z.enum(Object.keys(o) as [string, ...string[]]);
const L = AI_CALL_LIMITS;
const hour = z.number().int().min(0).max(24);
const Body = z.object({
  name: z.string().trim().min(2).max(30).regex(/^[\p{L}\p{M} .'-]+$/u, 'Use letters only: the AI says this name'),
  voice: oneOf(AI_VOICES), language: oneOf(AI_CALL_LANGUAGES), extraLanguages: z.array(oneOf(AI_CALL_LANGUAGES)).max(L.languages).default([]), tone: oneOf(AI_CALL_TONES).default('friendly'),
  greeting: z.string().trim().max(L.greeting).nullable().default(null), knowledge: z.string().trim().max(L.knowledge).default(''),
  handoverIds: z.array(z.string().uuid()).max(L.handover).default([]), helpFrom: hour.default(10), helpTo: hour.default(19),
  answersCalls: z.boolean().default(false), phoneNumberId: z.string().max(80).nullable().default(null),
  maxMinutes: z.number().int().min(L.maxMinutes.min).max(L.maxMinutes.max).default(L.maxMinutes.default), parallel: z.number().int().min(L.parallel.min).max(L.parallel.max).default(L.parallel.default), callsPerDay: z.number().int().min(L.callsPerDay.min).max(L.callsPerDay.max).default(L.callsPerDay.default),
  isActive: z.boolean().default(true),
}).strict();
const Key = z.object({ key: z.string().trim().min(16).max(300).regex(/^[\x21-\x7e]+$/, 'This does not look like an API key') }).strict();
const PAGE = 50;
const provider = async <T>(p: Promise<T>): Promise<T> => { try { return await p; } catch (e) { if (e instanceof ProviderError) throw new HttpException({ code: 'VOICE_PROVIDER', message: e.message }, 502); throw e; } };

/** AI callers of a business line (8.38), the organization's voice account, a test call to yourself, and what was said. */
export class AiCallingController {
  constructor(private db: DbService) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  /** The connected account is the organization's: only people with the integrations right for all of it may change it. */
  private mayConnect() { return auth().permissions['integrations.manage'] === 'ORGANIZATION'; }

  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const [callers, s, users, today] = await Promise.all([
        tx.aiCaller.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { createdAt: 'asc' } }), tx.aiCallSetting.findFirst(), this.people(tx, ws),
        tx.aiCallerCall.groupBy({ by: ['aiCallerId', 'direction'], where: { workspaceId: ws, isTest: false, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, _count: true, _sum: { durationSec: true } }),
      ]);
      const of = (id: string, d: string) => today.find((x) => x.aiCallerId === id && x.direction === d);
      return {
        account: { connected: !!s, keyHint: s?.keyHint ?? null, canConnect: this.mayConnect() }, people: users, myMobile: !!(await tx.user.findUnique({ where: { id: auth().userId }, select: { mobile: true } }))?.mobile, limits: L,
        callers: callers.map((c) => ({ ...this.view(c), hello: firstWords(c, ctx().tenant!.name, 'in'), last30: { in: of(c.id, 'inbound')?._count ?? 0, out: of(c.id, 'outbound')?._count ?? 0, minutes: Math.round(((of(c.id, 'inbound')?._sum.durationSec ?? 0) + (of(c.id, 'outbound')?._sum.durationSec ?? 0)) / 60) } })),
      };
    });
  }
  private view(c: AiCaller) {
    return { id: c.id, name: c.name, voice: c.voice, language: c.language, extraLanguages: c.extraLanguages, tone: c.tone, greeting: c.greeting, knowledge: c.knowledge, handoverIds: c.handoverIds, helpFrom: c.helpFrom, helpTo: c.helpTo, answersCalls: c.answersCalls, phoneNumberId: c.phoneNumberId, phoneNumber: c.phoneNumber, maxMinutes: c.maxMinutes, parallel: c.parallel, callsPerDay: c.callsPerDay, isActive: c.isActive, ready: !!c.providerOutId && !c.syncError, problem: c.syncError };
  }
  private people(tx: Tx, ws: string) {
    return tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: ws }, { workspaceId: null }], role: { permissions: { some: { isDeny: false, permission: { key: 'crm.lead.update' } } } } } } }, select: { id: true, name: true, mobile: true }, orderBy: { name: 'asc' } })
      .then((r) => r.map((u) => ({ value: u.id, label: u.name, hasMobile: !!u.mobile })));
  }

  // ── The voice account ──

  async connect(body: unknown) {
    const { key } = parse(Key, body);
    rateLimit(`ai-key:${tenantId()}`, 10);
    try { await bolna.check(key); } catch (e) { throw new BadRequestException({ code: 'KEY_REFUSED', message: e instanceof ProviderError ? e.message : 'The key could not be checked' }); }
    const ids = await this.db.tenant(async (tx) => {
      const old = await tx.aiCallSetting.findFirst();
      const data = { keyEnc: encrypt(key), keyHint: key.slice(-4), updatedById: auth().userId };
      if (old) { await tx.aiCallSetting.update({ where: { id: old.id }, data }); } else await tx.aiCallSetting.create({ data: { ...data, tenantId: tenantId(), secretEnc: encrypt(randomBytes(32).toString('hex')) } });
      await this.db.audit(tx, { entity: 'ai_calling', entityId: tenantId(), action: old ? 'ai_calling.key_changed' : 'ai_calling.connected', newValue: { keyHint: key.slice(-4) } });
      return (await tx.aiCaller.findMany({ where: { isArchived: false }, select: { id: true } })).map((c) => c.id);
    });
    for (const id of ids) await syncCaller(this.db, ctx().tenant!, id);
    return { ok: true };
  }
  disconnect() {
    return this.db.tenant(async (tx) => {
      await tx.aiCallSetting.deleteMany({});
      await tx.aiCaller.updateMany({ data: { providerInId: null, providerOutId: null, syncHash: null, syncedAt: null, phoneNumberId: null, phoneNumber: null, answersCalls: false } });
      await tx.callCampaign.updateMany({ where: { mode: 'ai', status: 'active' }, data: { status: 'paused' } });
      await this.db.audit(tx, { entity: 'ai_calling', entityId: tenantId(), action: 'ai_calling.disconnected' });
      return { ok: true };
    });
  }
  async numbers() {
    const a = await this.db.tenant((tx) => account(tx));
    return a ? provider(bolna.numbers(a.key)) : [];
  }

  // ── AI callers ──

  private async checked(tx: Tx, ws: string, body: z.infer<typeof Body>, old: AiCaller | null, numbers: ProviderNumber[]) {
    const problem = aiCallerProblem(body);
    if (problem) throw new BadRequestException({ code: 'AI_CALLER_INVALID', message: problem });
    const ok = await this.people(tx, ws);
    const bad = body.handoverIds.map((id) => ok.find((u) => u.value === id)).find((u) => !u?.hasMobile);
    if (body.handoverIds.length && (bad || body.handoverIds.some((id) => !ok.some((u) => u.value === id)))) throw new BadRequestException({ code: 'INVALID_AGENT', message: bad ? `${bad.label} has no mobile number, so a call cannot be connected` : 'A chosen person does not work in this business line' });
    const n = body.phoneNumberId ? numbers.find((x) => x.id === body.phoneNumberId) : null;
    if (body.phoneNumberId && !n) throw new BadRequestException({ code: 'BAD_NUMBER', message: 'This number is not in your voice account' });
    if (body.answersCalls) {
      const other = await tx.aiCaller.findFirst({ where: { phoneNumberId: body.phoneNumberId, answersCalls: true, isArchived: false, ...(old ? { id: { not: old.id } } : {}) }, select: { name: true } });
      if (other) throw new BadRequestException({ code: 'NUMBER_TAKEN', message: `${other.name} already answers this number` });
    }
    return { ...body, handoverIds: [...new Set(body.handoverIds)], extraLanguages: [...new Set(body.extraLanguages)].filter((l) => l !== body.language), greeting: body.greeting || null, phoneNumber: n?.phone ?? null, telephony: n?.company ?? null };
  }

  async save(id: string | null, body: unknown) {
    const input = parse(Body, body), ws = this.ws();
    const numbers = input.phoneNumberId ? await this.numbers() : [];
    const c = await this.db.tenant(async (tx) => {
      const old = id ? await this.own(tx, id) : null;
      if (!old && await tx.aiCaller.count({ where: { isArchived: false } }) >= L.callersPerOrg) throw new BadRequestException({ code: 'TOO_MANY', message: `At most ${L.callersPerOrg} AI callers per organization` });
      const data = await this.checked(tx, ws, input, old, numbers);
      const c = old ? await tx.aiCaller.update({ where: { id: old.id }, data }) : await tx.aiCaller.create({ data: { ...data, tenantId: tenantId(), workspaceId: ws, createdById: auth().userId } });
      const seen = (x: AiCaller) => ({ name: x.name, voice: x.voice, language: x.language, tone: x.tone, handoverIds: x.handoverIds, answersCalls: x.answersCalls, phoneNumber: x.phoneNumber, isActive: x.isActive });
      await this.db.audit(tx, { workspaceId: ws, entity: 'ai_caller', entityId: c.id, action: old ? 'ai_caller.updated' : 'ai_caller.created', oldValue: old ? seen(old) : undefined, newValue: seen(c) });
      return c;
    });
    const problem = await syncCaller(this.db, ctx().tenant!, c.id);
    return { id: c.id, problem };
  }
  private async own(tx: Tx, id: string) {
    const c = await tx.aiCaller.findUnique({ where: { id } });
    if (!c || c.isArchived || c.workspaceId !== this.ws()) throw new NotFoundException({ code: 'NOT_FOUND', message: 'AI caller not found' });
    return c;
  }

  async remove(id: string) {
    const { c, a } = await this.db.tenant(async (tx) => {
      const c = await this.own(tx, id);
      if (await tx.callCampaign.count({ where: { aiCallerId: id, status: { in: ['active', 'paused'] }, isArchived: false } })) throw new BadRequestException({ code: 'IN_USE', message: 'A campaign still uses this AI caller. Archive the campaign first.' });
      await tx.aiCaller.update({ where: { id }, data: { isArchived: true, isActive: false, answersCalls: false } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'ai_caller', entityId: id, action: 'ai_caller.removed', oldValue: { name: c.name } });
      return { c, a: await account(tx) };
    });
    // Best effort: an agent left behind at the provider does nothing, and its reports are ignored.
    if (a) for (const x of [c.providerInId, c.providerOutId]) if (x) await bolna.removeAgent(a.key, x).catch(() => undefined);
    return { ok: true };
  }

  /** The AI caller rings the signed-in person, on their own saved number only, so its voice can be heard. */
  async test(id: string, body: unknown) {
    const { message } = parse(z.object({ message: z.string().trim().min(L.message.min).max(L.message.max).optional() }).strict(), body ?? {});
    rateLimit(`ai-test:${auth().userId}`, 3);
    const t = ctx().tenant!;
    if (await isSandbox(this.db.platform, t.id)) throw new BadRequestException({ code: 'SANDBOX', message: 'A sandbox places no calls' });
    const x = await this.db.tenant(async (tx) => {
      const c = await this.own(tx, id), a = await account(tx);
      const me = await tx.user.findUniqueOrThrow({ where: { id: auth().userId }, select: { name: true, mobile: true } });
      if (!me.mobile) throw new BadRequestException({ code: 'NO_MOBILE', message: 'Add your mobile number to your profile first' });
      if (!a || !c.providerOutId || c.syncError || !c.isActive) throw new BadRequestException({ code: 'NOT_READY', message: c.syncError ?? 'Connect the voice account and switch the AI caller on first' });
      const facts = await callFacts(tx, c, null, me.name);
      return { c, a, to: me.mobile, data: { ...facts, message: message ?? 'This is a test call. Say one friendly sentence about the business, then ask if there is a question.' } };
    });
    const executionId = await provider(bolna.call(x.a.key, { agentId: x.c.providerOutId!, to: x.to, from: x.c.phoneNumber, data: x.data }));
    await this.db.tenant(async (tx) => {
      await tx.aiCallerCall.create({ data: { tenantId: t.id, aiCallerId: id, workspaceId: x.c.workspaceId, direction: 'outbound', phone: x.to, isTest: true, executionId, checkAt: new Date(Date.now() + 30_000) } });
      await this.db.audit(tx, { workspaceId: x.c.workspaceId, entity: 'ai_caller', entityId: id, action: 'ai_caller.test_call' });
    });
    return { ok: true };
  }

  // ── What happened ──

  log(q: { page?: string; caller?: string; only?: string }) {
    const ws = this.ws(), page = Math.max(0, Number(q.page) || 0);
    return this.db.tenant(async (tx) => {
      // A manager who sees only a team sees only that team's customers here too.
      const wide = ['WORKSPACE', 'ORGANIZATION'].includes(auth().permissions['crm.lead.view'] ?? '');
      const where: Prisma.AiCallerCallWhereInput = { workspaceId: ws, isTest: false, ...(q.caller && /^[0-9a-f-]{36}$/.test(q.caller) ? { aiCallerId: q.caller } : {}), ...(q.only === 'person' ? { OR: [{ solved: false }, { handedTo: { not: null } }] } : q.only === 'inbound' || q.only === 'outbound' ? { direction: q.only } : {}) };
      if (!wide) where.leadId = { in: (await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { workspaceId: ws, id: { in: (await tx.aiCallerCall.findMany({ where: { ...where, leadId: { not: null } }, distinct: ['leadId'], select: { leadId: true }, orderBy: { createdAt: 'desc' }, take: 5000 })).map((x) => x.leadId!) } }] }, select: { id: true } })).map((l) => l.id) };
      const rows = await tx.aiCallerCall.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page * PAGE, take: PAGE + 1 });
      const [fa, callers, customers, people, calls] = await Promise.all([
        fieldAccess(tx), tx.aiCaller.findMany({ select: { id: true, name: true } }), tx.customer.findMany({ where: { id: { in: rows.flatMap((r) => r.customerId ?? []) } }, select: { id: true, name: true } }),
        tx.user.findMany({ where: { id: { in: rows.flatMap((r) => r.handedTo ?? []) } }, select: { id: true, name: true } }), tx.call.findMany({ where: { id: { in: rows.flatMap((r) => r.callRowId ?? []) } }, select: { id: true, transcript: true } }),
      ]);
      const name = (l: { id: string; name: string }[], id: string | null) => l.find((x) => x.id === id)?.name ?? null;
      return {
        more: rows.length > PAGE,
        rows: rows.slice(0, PAGE).map((r) => ({ id: r.id, at: r.createdAt, direction: r.direction, status: r.status, caller: name(callers, r.aiCallerId), leadId: r.leadId, customer: name(customers, r.customerId), phone: contact(fa, 'mobile', r.phone || null), durationSec: r.durationSec, summary: r.summary, solved: r.solved, optOut: r.optOut, handedTo: name(people, r.handedTo), handedOk: r.handedOk, error: r.error, campaign: !!r.campaignId, transcript: calls.find((c) => c.id === r.callRowId)?.transcript ?? null })),
      };
    });
  }
}

const Report = z.object({ id: z.string().regex(/^[\w-]{8,80}$/), agent_id: z.string().regex(/^[\w-]{8,80}$/) });

/**
 * What the voice provider asks and reports, without a signed-in person. The report only says "look at this call": UBOS
 * then asks the provider itself, so a made-up report changes nothing. The lookup gives a first name and whom to
 * connect, never more, because a caller's number can be faked.
 */
export class AiCallingPublicController {
  constructor(private db: DbService) {}

  report(org: string, token: string, body: unknown) {
    rateLimit(`ai-report:${ctx().ip ?? 'unknown'}:${org.slice(0, 60)}`, 600);
    return asTenantWith('svc.ai_calls', this.db, org, (t) => this.db.tenant(async (tx) => {
      const a = await account(tx);
      if (!a || !tokenOk(a.secret, 'report', token)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      const r = Report.safeParse(body);
      if (!r.success) return { ok: true, ignored: true };
      const now = new Date();
      const known = await tx.aiCallerCall.updateMany({ where: { executionId: r.data.id, status: 'dialing' }, data: { checkAt: now } });
      if (known.count) return { ok: true };
      // An incoming call UBOS has not heard of: written down now, and filled in from the provider.
      const c = await tx.aiCaller.findFirst({ where: { providerInId: r.data.agent_id, isArchived: false }, select: { id: true, workspaceId: true } });
      if (!c) return { ok: true, ignored: true };
      await tx.aiCallerCall.createMany({ data: [{ tenantId: t.id, aiCallerId: c.id, workspaceId: c.workspaceId, direction: 'inbound', executionId: r.data.id, checkAt: now }], skipDuplicates: true });
      return { ok: true };
    }));
  }

  customer(org: string, bearer: string | undefined, q: { contact_number?: string; agent_id?: string }) {
    rateLimit(`ai-lookup:${ctx().ip ?? 'unknown'}:${org.slice(0, 60)}`, 600);
    return asTenantWith('svc.ai_calls', this.db, org, () => this.db.tenant(async (tx) => {
      const a = await account(tx);
      if (!a || !tokenOk(a.secret, 'lookup', /^Bearer (\S+)$/i.exec(bearer ?? '')?.[1])) throw new UnauthorizedException({ code: 'BAD_TOKEN', message: 'Token not valid' });
      const c = await tx.aiCaller.findFirst({ where: { providerInId: String(q.agent_id ?? ''), isArchived: false } });
      if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      const phone = normalizeMobile(String(q.contact_number ?? '').replace(/^ /, '+')); // a "+" in an address arrives as a space
      const lead = phone ? await leadForNumber(tx, phone, null) : null;
      const who = lead ? await tx.customer.findUnique({ where: { id: lead.customerId }, select: { name: true } }) : null;
      return callFacts(tx, c, lead, who?.name ?? null);
    }));
  }
}

/** Routes of AiCallingController (Express). */
export const AiCallingRoutes = controller({ prefix: 'api/v1/ai-calling', feature: 'svc.ai_calls', create: (get) => new AiCallingController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'crm.campaign.manage' }, () => c.list());
  r.get('numbers', { perm: 'crm.campaign.manage' }, () => c.numbers());
  r.get('calls', { perm: 'crm.campaign.manage' }, (req) => c.log({ page: query(req, 'page'), caller: query(req, 'caller'), only: query(req, 'only') }));
  r.put('account', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.connect(req.body));
  r.delete('account', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, () => c.disconnect());
  r.post('callers', { perm: 'crm.campaign.manage', minScope: 'WORKSPACE' }, (req) => c.save(null, req.body));
  r.put('callers/:id', { perm: 'crm.campaign.manage', minScope: 'WORKSPACE' }, (req) => c.save(uuid(param(req, 'id')), req.body));
  r.delete('callers/:id', { perm: 'crm.campaign.manage', minScope: 'WORKSPACE' }, (req) => c.remove(uuid(param(req, 'id'))));
  r.post('callers/:id/test', { perm: 'crm.campaign.manage', minScope: 'WORKSPACE', status: 200 }, (req) => c.test(uuid(param(req, 'id')), req.body));
});
/** Routes of AiCallingPublicController (Express). */
export const AiCallingPublicRoutes = controller({ prefix: 'public/ai-calls/:org', create: (get) => new AiCallingPublicController(get(DbService)) }, (r, c) => {
  r.post('report/:token', { status: 200 }, (req) => c.report(param(req, 'org'), param(req, 'token'), req.body));
  r.get('customer', {}, (req) => c.customer(param(req, 'org'), header(req, 'authorization'), { contact_number: query(req, 'contact_number'), agent_id: query(req, 'agent_id') }));
});
