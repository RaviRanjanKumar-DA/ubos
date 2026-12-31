import { randomInt } from 'crypto';
import { Prisma } from '@ubos/database';
import { chatLink, cleanWeekHours, DEFAULT_WEEK_HOURS, middle, newLinkCode, waCost, WA_FREE_SERVICE, waTier } from '@ubos/shared';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { scopedPeople } from '../../common/scope';
import { controller, param, query } from '../../http/router';
import { typedBlanks } from '../bulk-messages/audience';
import { graphCall } from '../whatsapp/graph';
import { WhatsAppService } from '../whatsapp/whatsapp.service';

const Reply = z.string().trim().max(1000);
const Settings = z.object({
  welcomeOn: z.boolean(), welcomeText: Reply, awayOn: z.boolean(), awayText: Reply, hours: z.record(z.string(), z.array(z.tuple([z.number().int(), z.number().int()])).max(3)),
  shareChats: z.boolean(), shareWith: z.array(z.string().uuid()).max(100), remindMinutes: z.number().int().min(0).max(1440), closeAfterDays: z.number().int().min(0).max(90),
}).partial();
const Link = z.object({ name: z.string().trim().min(2).max(60), text: z.string().trim().min(1).max(300) });
const Web = z.string().trim().max(256).regex(/^https?:\/\/[^\s]+$/i, 'A web address starts with https://');
const Profile = z.object({ about: z.string().trim().min(1).max(139), address: z.string().trim().max(256), description: z.string().trim().max(512), email: z.string().trim().email().max(128).or(z.literal('')), websites: z.array(Web).max(2) }).partial();
const bad = (code: string, message: string) => new BadRequestException({ code, message });

interface Health { phone: string | null; name: string | null; quality: string | null; status: string | null; nameStatus: string | null; tier: string | null; profile: { about?: string; address?: string; description?: string; email?: string; websites?: string[] } | null }

/** WhatsApp CRM (8.43): automatic replies, chat links, the number itself and the report. */
export class WhatsAppCrmController {
  constructor(private db: DbService, private wa: WhatsAppService) {}

  // ── Automatic replies ──

  settings() {
    return this.db.tenant(async (tx) => {
      const [s, users] = await Promise.all([tx.whatsAppSetting.findFirst(), tx.user.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } })]);
      return {
        welcomeOn: s?.welcomeOn ?? false, welcomeText: s?.welcomeText || 'Hello {{first_name}}, thank you for writing to {{business}}. We will answer you soon.', awayOn: s?.awayOn ?? false, awayText: s?.awayText || 'Thank you for your message. We are closed now and will answer when we open.',
        hours: s && Object.keys(s.hours as object).length ? s.hours : DEFAULT_WEEK_HOURS, shareChats: s?.shareChats ?? false, shareWith: s?.shareWith ?? [], remindMinutes: s?.remindMinutes ?? 0, closeAfterDays: s?.closeAfterDays ?? 0, people: users, canManage: auth().permissions['crm.whatsapp.broadcast'] === 'ORGANIZATION',
      };
    });
  }
  save(body: unknown) {
    const input = parsePatch(Settings, body);
    if (input.hours) try { input.hours = cleanWeekHours(input.hours) as typeof input.hours; } catch (e) { throw bad('INVALID_HOURS', (e as Error).message); }
    for (const t of [input.welcomeText, input.awayText]) if (t && typedBlanks(t).some((b) => !['name', 'first_name', 'business'].includes(b))) throw bad('BAD_BLANK', 'Only {{name}}, {{first_name}} and {{business}} can be used here');
    return this.db.tenant(async (tx) => {
      const old = await tx.whatsAppSetting.findFirst();
      const now = { ...old, ...input };
      if (now.welcomeOn && !now.welcomeText) throw bad('NO_TEXT', 'Write the welcome message');
      if (now.awayOn && !now.awayText) throw bad('NO_TEXT', 'Write the message for when you are closed');
      if (input.shareWith) input.shareWith = (await tx.user.findMany({ where: { id: { in: input.shareWith }, isActive: true }, select: { id: true } })).map((u) => u.id);
      if (now.shareChats && !(input.shareWith ?? old?.shareWith ?? []).length) throw bad('NO_PEOPLE', 'Choose who gets new chats');
      await tx.whatsAppSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...input }, update: input });
      await this.db.audit(tx, { entity: 'whatsapp_setting', entityId: tenantId(), action: 'whatsapp_setting.changed', newValue: { ...input, welcomeText: undefined, awayText: undefined } as never });
      return { ok: true };
    });
  }

  // ── Chat links ──

  private lines() { const a = auth(); return a.workspaceId ? [a.workspaceId] : a.accessibleWorkspaceIds; }
  links() {
    return this.db.tenant(async (tx) => {
      const [rows, s] = await Promise.all([tx.whatsAppLink.findMany({ where: { workspaceId: { in: this.lines() }, isArchived: false }, orderBy: { createdAt: 'desc' }, take: 200 }), tx.whatsAppSetting.findFirst({ select: { health: true } })]);
      const phone = (s?.health as unknown as Health | null)?.phone ?? null;
      return { phone, links: rows.map((l) => ({ id: l.id, name: l.name, text: l.text, code: l.code, chats: l.chats, createdAt: l.createdAt, url: phone ? chatLink(phone, l.text, l.code) : null })) };
    });
  }
  addLink(body: unknown) {
    const input = parse(Link, body);
    const ws = auth().workspaceId;
    if (!ws) throw bad('WORKSPACE_REQUIRED', 'Choose a business line first');
    return this.db.tenant(async (tx) => {
      if ((await tx.whatsAppLink.count({ where: { workspaceId: ws, isArchived: false } })) >= 200) throw bad('TOO_MANY', 'Put away a link you no longer use first');
      let code = newLinkCode((n) => randomInt(n));
      while (await tx.whatsAppLink.count({ where: { code } })) code = newLinkCode((n) => randomInt(n));
      const l = await tx.whatsAppLink.create({ data: { tenantId: tenantId(), workspaceId: ws, code, createdById: auth().userId, ...input } });
      return { id: l.id };
    });
  }
  archiveLink(id: string) {
    return this.db.tenant(async (tx) => {
      const n = await tx.whatsAppLink.updateMany({ where: { id, workspaceId: { in: this.lines() } }, data: { isArchived: true } });
      if (!n.count) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This link was not found' });
      return { ok: true };
    });
  }

  // ── The number ──

  private async connection() {
    const cfg = await this.db.tenant((tx) => this.wa.config(tx));
    if (!cfg) throw bad('WHATSAPP_OFF', 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)');
    return cfg;
  }
  number() {
    return this.db.tenant(async (tx) => {
      const [s, cfg] = await Promise.all([tx.whatsAppSetting.findFirst(), this.wa.config(tx)]);
      const h = (s?.health ?? null) as unknown as Health | null;
      return { canManage: auth().permissions['crm.whatsapp.broadcast'] === 'ORGANIZATION', connected: !!cfg, checkedAt: s?.healthAt ?? null, health: h, limit: h ? waTier(h.tier) : undefined, unlimited: !!h && waTier(h.tier) === null };
    });
  }
  /** Asks Meta about the number. The limit has had two names over the years, so it is asked on its own. */
  async refresh() {
    rateLimit(`wa-number:${tenantId()}`, 10);
    const cfg = await this.connection();
    const phone = encodeURIComponent(cfg.values.phoneNumberId ?? '');
    const ask = <T>(path: string) => graphCall<T>(cfg, 'GET', path);
    const n = await ask<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; status?: string; name_status?: string }>(`${phone}?fields=display_phone_number,verified_name,quality_rating,status,name_status`);
    const tier = await ask<{ whatsapp_business_manager_messaging_limit?: string }>(`${phone}?fields=whatsapp_business_manager_messaging_limit`).then((r) => r.whatsapp_business_manager_messaging_limit).catch(() => null)
      ?? await ask<{ messaging_limit_tier?: string }>(`${phone}?fields=messaging_limit_tier`).then((r) => r.messaging_limit_tier).catch(() => null);
    const profile = await ask<{ data?: NonNullable<Health['profile']>[] }>(`${phone}/whatsapp_business_profile?fields=about,address,description,email,websites`).then((r) => r.data?.[0] ?? null).catch(() => null);
    const digits = (n.display_phone_number ?? '').replace(/\D/g, '');
    const s = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : null);
    const health: Health = {
      phone: digits ? `+${digits}` : null, name: s(n.verified_name, 200), quality: s(n.quality_rating), status: s(n.status), nameStatus: s(n.name_status), tier: s(tier),
      profile: profile ? { about: s(profile.about, 200) ?? '', address: s(profile.address, 300) ?? '', description: s(profile.description, 600) ?? '', email: s(profile.email, 200) ?? '', websites: (profile.websites ?? []).slice(0, 2).map(String) } : null,
    };
    await this.db.tenant((tx) => tx.whatsAppSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), health: health as unknown as Prisma.InputJsonValue, healthAt: new Date() }, update: { health: health as unknown as Prisma.InputJsonValue, healthAt: new Date() } }));
    return this.number();
  }
  /** What customers see when they open our WhatsApp profile. */
  async profile(body: unknown) {
    const input = parsePatch(Profile, body);
    const cfg = await this.connection();
    await graphCall(cfg, 'POST', `${encodeURIComponent(cfg.values.phoneNumberId ?? '')}/whatsapp_business_profile`, { messaging_product: 'whatsapp', ...input });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'whatsapp_setting', entityId: tenantId(), action: 'whatsapp_profile.changed', newValue: input as never }));
    return this.refresh();
  }

  // ── Report ──

  report(q: unknown) {
    const { days } = parse(z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d)).default(30) }), q);
    const since = new Date(Date.now() - days * 86_400_000);
    return this.db.tenant(async (tx) => {
      const people = await scopedPeople(tx, auth().permissions['crm.whatsapp.broadcast']);
      const mine: Prisma.ConversationWhereInput = { channel: 'whatsapp', OR: [{ workspaceId: { in: this.lines() } }, ...(auth().workspaceId ? [] : [{ workspaceId: null }])], ...(people ? { assigneeId: { in: people } } : {}) };
      const sql = Prisma.sql`c."channel" = 'whatsapp' AND (c."workspaceId" IN (${Prisma.join(this.lines().length ? this.lines() : ['-'])}) ${auth().workspaceId ? Prisma.empty : Prisma.sql`OR c."workspaceId" IS NULL`}) ${people ? Prisma.sql`AND c."assigneeId" IN (${Prisma.join(people.length ? people : ['-'])})` : Prisma.empty}`;
      const from = Prisma.sql`FROM "Message" m JOIN "Conversation" c ON c."id" = m."conversationId" WHERE m."createdAt" >= ${since} AND ${sql}`;
      const [daily, statuses, prices, answers, waiting, open, fresh, ads, links, optOuts] = await Promise.all([
        tx.$queryRaw<{ day: string; direction: string; n: number }[]>`SELECT to_char(m."createdAt" + interval '330 minutes', 'YYYY-MM-DD') AS day, m."direction", count(*)::int AS n ${from} GROUP BY 1, 2 ORDER BY 1`,
        tx.$queryRaw<{ status: string; n: number }[]>`SELECT m."status", count(*)::int AS n ${from} AND m."direction" = 'out' GROUP BY 1`,
        tx.$queryRaw<{ category: string; billable: boolean | null; n: number }[]>`SELECT m."priceCategory" AS category, m."billable", count(*)::int AS n ${from} AND m."direction" = 'out' AND m."priceCategory" IS NOT NULL GROUP BY 1, 2`,
        tx.$queryRaw<{ userId: string | null; answerSec: number }[]>`SELECT m."userId", m."answerSec" ${from} AND m."answerSec" IS NOT NULL ORDER BY m."createdAt" DESC LIMIT 20000`,
        tx.conversation.count({ where: { ...mine, waitingSince: { not: null }, status: 'open' } }),
        tx.conversation.count({ where: { ...mine, status: 'open', quiet: false } }),
        tx.conversation.count({ where: { ...mine, createdAt: { gte: since }, lastInboundAt: { not: null } } }),
        tx.conversation.findMany({ where: { ...mine, createdAt: { gte: since }, adInfo: { path: ['kind'], equals: 'ad' } }, select: { adInfo: true, leadId: true }, take: 5000 }),
        tx.whatsAppLink.findMany({ where: { workspaceId: { in: this.lines() }, chats: { gt: 0 } }, orderBy: { chats: 'desc' }, take: 10, select: { id: true, name: true, chats: true } }),
        tx.messageOptOut.count({ where: { channel: { in: ['whatsapp', 'whatsapp_marketing'] }, createdAt: { gte: since } } }),
      ]);
      const replies = await tx.$queryRaw<{ userId: string; n: number }[]>`SELECT m."userId", count(*)::int AS n ${from} AND m."direction" = 'out' AND m."userId" IS NOT NULL AND m."broadcastId" IS NULL GROUP BY 1`;
      const names = new Map((await tx.user.findMany({ where: { id: { in: replies.map((r) => r.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const times = new Map<string, number[]>();
      for (const a of answers) if (a.userId) times.set(a.userId, [...(times.get(a.userId) ?? []), a.answerSec]);
      const st = (s: string) => statuses.find((x) => x.status === s)?.n ?? 0;
      const byAd = new Map<string, { id: string; name: string; chats: number; leads: number }>();
      for (const a of ads) { const i = a.adInfo as { headline?: string | null; id?: string | null }; const k = i.id ?? i.headline ?? '-'; const x = byAd.get(k) ?? { id: k, name: i.headline ?? i.id ?? 'Advertisement', chats: 0, leads: 0 }; x.chats++; if (a.leadId) x.leads++; byAd.set(k, x); }
      const billed = new Map<string, { billable: number; free: number }>();
      for (const p of prices) { const x = billed.get(p.category) ?? { billable: 0, free: 0 }; if (p.billable === false) x.free += p.n; else x.billable += p.n; billed.set(p.category, x); }
      return {
        days, waiting, open, newChats: fresh, optOuts, daily,
        sent: st('sent') + st('delivered') + st('read'), delivered: st('delivered') + st('read'), read: st('read'), failed: st('failed'), received: daily.filter((d) => d.direction === 'in').reduce((n, d) => n + d.n, 0),
        answer: middle(answers.map((a) => a.answerSec)),
        people: replies.map((r) => ({ id: r.userId, name: names.get(r.userId) ?? 'Somebody who left', replies: r.n, answer: middle(times.get(r.userId) ?? []) })).sort((a, b) => b.replies - a.replies).slice(0, 50),
        prices: [...billed].map(([category, x]) => ({ category, ...x, rupees: waCost(category, x.billable) })), freeService: WA_FREE_SERVICE,
        ads: [...byAd.values()].sort((a, b) => b.chats - a.chats).slice(0, 10), links,
      };
    }, { timeoutMs: 30_000 });
  }
}

/** Routes of WhatsAppCrmController (Express). */
export const WhatsAppCrmRoutes = controller({ prefix: 'api/v1/whatsapp', feature: 'svc.whatsapp_crm', perm: 'crm.whatsapp.broadcast', create: (get) => new WhatsAppCrmController(get(DbService), get(WhatsAppService)) }, (r, c) => {
  r.get('settings', {}, () => c.settings());
  r.patch('settings', { minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.get('links', {}, () => c.links());
  r.post('links', {}, (req) => c.addLink(req.body));
  r.delete('links/:id', {}, (req) => c.archiveLink(param(req, 'id')));
  r.get('number', {}, () => c.number());
  r.post('number', {}, () => c.refresh());
  r.patch('profile', { minScope: 'ORGANIZATION' }, (req) => c.profile(req.body));
  r.get('report', {}, (req) => c.report(query(req)));
});
