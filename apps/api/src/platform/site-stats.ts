import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { appendAudit, withTenant, type Prisma, type PrismaClient } from '@ubos/database';
import { LIVE_TENANT_STATUSES, SITE_STATS, dayList, deviceOf, isBotAgent, istClock, istInstant, parseSiteHit, pctOf, siteFunnel, type Attribution } from '@ubos/shared';
import { BadRequestException, NotFoundException } from '../http/exceptions';
import { DbService } from '../common/db.service';
import { contextStore, ctx } from '../common/context';
import { parse } from '../common/errors';
import { Logger } from '../common/logger';
import { overLimit, rateLimit } from '../common/rate-limit';
import { normalizeIp } from '../auth/ip';
import { decrypt, encrypt } from '../auth/crypto';
import { intakeLead } from '../common/lead-intake';
import { apiBase } from '../modules/connected/providers';
import { controller, query } from '../http/router';
import { PlatformGuard } from './console-guard';
import { platformSettings } from './billing-lifecycle';

const log = new Logger('SiteStats');

/** The website's own addresses (WEB_ORIGIN, comma separated). Page views are taken only from these. */
const webOrigins = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; } };
const ownHosts = () => [...new Set([...webOrigins(), apiBase()].map(hostOf).filter((h): h is string => !!h))];

/**
 * Today's salt for the daily visitor id: random, kept encrypted in PlatformSetting and replaced on the first page
 * view of each IST day, so yesterday's ids can never be linked to today's or turned back into an address.
 */
let saltCache: { day: string; salt: string } | null = null;
async function daySalt(p: PrismaClient, day: string): Promise<string> {
  if (saltCache?.day === day) return saltCache.salt;
  const read = async () => {
    const s = await p.platformSetting.findUnique({ where: { id: 'default' }, select: { siteSaltDay: true, siteSaltEnc: true } });
    if (s?.siteSaltDay === day && s.siteSaltEnc) { try { return decrypt(s.siteSaltEnc); } catch { return null; } }
    return null;
  };
  let salt = await read();
  if (!salt) {
    const fresh = randomBytes(32).toString('hex');
    await p.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', siteSaltDay: day, siteSaltEnc: encrypt(fresh) }, update: {} });
    // Only one process wins the day's salt; the others read the winner's.
    await p.platformSetting.updateMany({ where: { id: 'default', OR: [{ siteSaltDay: null }, { siteSaltDay: { not: day } }] }, data: { siteSaltDay: day, siteSaltEnc: encrypt(fresh) } });
    salt = (await read()) ?? fresh;
  }
  saltCache = { day, salt };
  return salt;
}

/** Public end: one page view from the UBOS website. Always answers 204; foreign, bot or malformed page views are dropped. */
export class SiteHitController {
  constructor(private db: DbService) {}

  async hit(raw: unknown, req: Request) {
    const origin = String(req.headers.origin ?? '').replace(/\/$/, '');
    if (!origin || !webOrigins().includes(origin)) return; // only our own website's pages
    const ua = String(req.headers['user-agent'] ?? '');
    if (req.headers.dnt === '1' || req.headers['sec-gpc'] === '1' || isBotAgent(ua)) return; // asked not to be tracked, or not a person
    const ip = normalizeIp(req.ip) ?? 'unknown';
    if (overLimit(`sitehit:${ip}`, 60) || overLimit('sitehit:all', 3000)) return;
    const h = parseSiteHit(raw, ownHosts());
    if (!h) return;
    const day = istClock(new Date()).day;
    const salt = await daySalt(this.db.platform, day);
    const visitor = createHash('sha256').update(`${salt}|${ip}|${ua}`).digest('hex').slice(0, 16);
    await this.db.platform.siteHit.create({ data: { day, visitor, path: h.path, landing: h.landing, source: h.source, referrer: h.referrer, campaign: h.campaign, device: deviceOf(ua) } })
      .catch((e: Error) => log.warn(`Page view not saved: ${e.message}`));
  }
}

const n = (v: unknown) => Number(v ?? 0);

/** Owner Dashboard: visitors per day, top pages, sources, devices and the visitor → sign-up → trial → paid funnel. */
export async function siteStats(p: PrismaClient, days: number, now = new Date()) {
  const today = istClock(now).day;
  const from = istClock(new Date(istInstant(today, '12:00').getTime() - (days - 1) * 86_400_000)).day;
  const since = istInstant(from, '00:00');
  const [daily, pages, sources, campaigns, devices, live, leads, orgs] = await Promise.all([
    p.$queryRaw<{ day: string; visitors: bigint; views: bigint; visits: bigint }[]>`
      SELECT "day", COUNT(DISTINCT "visitor") AS visitors, COUNT(*) AS views, COUNT(*) FILTER (WHERE "landing") AS visits FROM "SiteHit" WHERE "day" >= ${from} GROUP BY "day"`,
    p.$queryRaw<{ path: string; views: bigint; visitors: bigint }[]>`
      SELECT "path", COUNT(*) AS views, COUNT(DISTINCT ("day", "visitor")) AS visitors FROM "SiteHit" WHERE "day" >= ${from} GROUP BY "path" ORDER BY views DESC, "path" LIMIT 10`,
    p.$queryRaw<{ source: string; visits: bigint }[]>`
      SELECT "source", COUNT(*) AS visits FROM "SiteHit" WHERE "day" >= ${from} AND "landing" GROUP BY "source" ORDER BY visits DESC, "source" LIMIT 10`,
    p.$queryRaw<{ campaign: string; visits: bigint }[]>`
      SELECT "campaign", COUNT(*) AS visits FROM "SiteHit" WHERE "day" >= ${from} AND "landing" AND "campaign" IS NOT NULL GROUP BY "campaign" ORDER BY visits DESC LIMIT 5`,
    p.$queryRaw<{ device: string; visitors: bigint }[]>`
      SELECT "device", COUNT(DISTINCT ("day", "visitor")) AS visitors FROM "SiteHit" WHERE "day" >= ${from} GROUP BY "device" ORDER BY visitors DESC`,
    p.$queryRaw<{ visitors: bigint }[]>`SELECT COUNT(DISTINCT "visitor") AS visitors FROM "SiteHit" WHERE "at" > ${new Date(now.getTime() - 5 * 60_000)}`,
    p.salesLead.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    p.tenant.findMany({ where: { signedUpVia: 'self_serve', isInternal: false, sandboxOfId: null, createdAt: { gte: since } }, select: { id: true, createdAt: true } }),
  ]);
  const paidOrgs = orgs.length ? new Set((await p.platformInvoice.findMany({ where: { tenantId: { in: orgs.map((o) => o.id) }, status: { not: 'void' } }, select: { tenantId: true } })).map((i) => i.tenantId)) : new Set<string>();
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const countBy = (list: { createdAt: Date }[]) => { const m = new Map<string, number>(); for (const x of list) { const d = istClock(x.createdAt).day; m.set(d, (m.get(d) ?? 0) + 1); } return m; };
  const leadDays = countBy(leads), orgDays = countBy(orgs);
  const series = dayList(from, today).map((day) => ({ day, visitors: n(byDay.get(day)?.visitors), views: n(byDay.get(day)?.views), visits: n(byDay.get(day)?.visits), signups: leadDays.get(day) ?? 0, trials: orgDays.get(day) ?? 0 }));
  const visitors = series.reduce((s, d) => s + d.visitors, 0);
  const totals = { visitors, views: series.reduce((s, d) => s + d.views, 0), visits: series.reduce((s, d) => s + d.visits, 0), signups: leads.length, trials: orgs.length, paid: paidOrgs.size, liveNow: n(live[0]?.visitors) };
  const deviceTotal = devices.reduce((s, d) => s + n(d.visitors), 0);
  return {
    from, to: today, days, totals,
    conversionPct: pctOf(leads.length, visitors),
    series,
    funnel: siteFunnel({ visitors, started: leads.length, orgs: orgs.length, paid: paidOrgs.size }),
    pages: pages.map((r) => ({ path: r.path, views: n(r.views), visitors: n(r.visitors) })),
    sources: sources.map((r) => ({ source: r.source, visits: n(r.visits), pct: pctOf(n(r.visits), totals.visits) })),
    campaigns: campaigns.map((r) => ({ campaign: r.campaign, visits: n(r.visits) })),
    devices: devices.map((r) => ({ device: r.device, visitors: n(r.visitors), pct: pctOf(n(r.visitors), deviceTotal) })),
  };
}

// ── UBOS's own sales in UBOS ────────────────────────────────────────────────────────────────────────────────

export interface InboxLead { email: string; phone?: string | null; name?: string | null; company?: string | null; attribution?: Attribution | null; remark: string }

/**
 * Sends a website sign-up into the owner's own organization (Platform Console → Sales leads → Your own CRM) as a
 * CRM lead in the chosen business line, through the same lead intake as every web form: duplicates become a remark
 * on the open lead, assignment rules apply. Returns the lead id, or null when not set up or the lead was refused.
 * Never throws: a sign-up must not fail because of this.
 */
export async function pushToSalesInbox(db: DbService, lead: InboxLead): Promise<string | null> {
  try {
    const p = db.platform;
    const s = await platformSettings(p);
    if (!s.salesTenantId || !s.salesWorkspaceId) return null;
    const t = await p.tenant.findUnique({ where: { id: s.salesTenantId }, select: { id: true, slug: true, name: true, status: true } });
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) return null;
    const name = (lead.name?.trim() || lead.email.split('@')[0]).slice(0, 120);
    // A later step (finishing the sign-up) sends no phone: use the one given when the code was asked for.
    const phone = lead.phone || (await p.salesLead.findUnique({ where: { email: lead.email }, select: { phone: true } }))?.phone || null;
    const remark = [lead.remark, lead.company ? `Company: ${lead.company}` : null].filter(Boolean).join(' · ');
    const r = await contextStore.run({ traceId: randomUUID(), ip: null, tenant: { id: t.id, slug: t.slug, name: t.name, status: t.status } }, () =>
      withTenant(db.app, t.id, (tx) => intakeLead(tx, t.id, s.salesWorkspaceId!, { name, email: lead.email, mobile: phone, source: 'website', remark, attribution: lead.attribution ?? undefined }, 'add_remark', 'UBOS website sign-up')));
    if (!r.leadId) { log.warn(`Website sign-up not added to your CRM: ${r.errors.join('; ')}`); return null; }
    await p.salesLead.updateMany({ where: { email: lead.email }, data: { crmLeadId: r.leadId } });
    return r.leadId;
  } catch (e) {
    log.warn(`Website sign-up not added to your CRM: ${(e as Error).message}`);
    return null;
  }
}

const InboxBody = z.object({ tenantId: z.string().uuid().nullable(), workspaceId: z.string().uuid().nullable() })
  .refine((b) => !!b.tenantId === !!b.workspaceId, 'Choose both the organization and the business line, or neither');

/** Owner panel: visitor stats and the "your own CRM" setting for website sign-ups. */
export class SiteOwnerController {
  constructor(private db: DbService) {}

  stats(daysRaw: unknown) {
    const days = Number(daysRaw ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > SITE_STATS.maxDays) throw new BadRequestException({ code: 'BAD_RANGE', message: `Choose 1 to ${SITE_STATS.maxDays} days` });
    return siteStats(this.db.platform, days);
  }

  /** The current setting, every live organization with its business lines to choose from, and what the choice needs. */
  async inbox() {
    const p = this.db.platform;
    const s = await platformSettings(p);
    const tenants = await p.tenant.findMany({
      where: { sandboxOfId: null, status: { in: [...LIVE_TENANT_STATUSES] } }, orderBy: [{ isInternal: 'desc' }, { name: 'asc' }], take: 500,
      select: { id: true, name: true, slug: true, isInternal: true, workspaces: { where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } } },
    });
    const chosen = s.salesTenantId ? await p.organizationSetting.findFirst({ where: { tenantId: s.salesTenantId }, select: { leadIdentifier: true } }) : null;
    const [linked, waiting] = await Promise.all([p.salesLead.count({ where: { crmLeadId: { not: null } } }), p.salesLead.count({ where: { crmLeadId: null } })]);
    return { tenantId: s.salesTenantId, workspaceId: s.salesWorkspaceId, leadIdentifier: chosen?.leadIdentifier ?? null, linked, waiting, tenants };
  }

  async saveInbox(body: unknown) {
    const input = parse(InboxBody, body);
    const p = this.db.platform;
    const old = await platformSettings(p);
    if (input.tenantId) {
      const ws = await p.workspace.findFirst({ where: { id: input.workspaceId!, tenantId: input.tenantId, isArchived: false }, select: { id: true, tenant: { select: { status: true, sandboxOfId: true } } } });
      if (!ws || ws.tenant.sandboxOfId || !LIVE_TENANT_STATUSES.includes(ws.tenant.status)) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'That business line was not found in this organization' });
    }
    await p.$transaction(async (tx) => {
      const data = { salesTenantId: input.tenantId, salesWorkspaceId: input.workspaceId, updatedAt: new Date() };
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
      // The organization that runs UBOS's own sales is your company: it is left out of sales figures and never expires.
      if (input.tenantId) await tx.tenant.update({ where: { id: input.tenantId }, data: { isInternal: true } });
      await appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform', entityId: 'default', action: 'platform.sales_inbox_saved',
        oldValue: { tenantId: old.salesTenantId, workspaceId: old.salesWorkspaceId }, newValue: input });
    });
    return this.inbox();
  }

  /** Sends website sign-ups that are not in your CRM yet (oldest first, up to 200 per press). */
  async syncInbox() {
    rateLimit(`sales-inbox-sync:${ctx().platformUserId}`, 3);
    const p = this.db.platform;
    const s = await platformSettings(p);
    if (!s.salesTenantId || !s.salesWorkspaceId) throw new BadRequestException({ code: 'INBOX_NOT_SET', message: 'Choose your organization and business line first' });
    const rows = await p.salesLead.findMany({ where: { crmLeadId: null }, orderBy: { createdAt: 'asc' }, take: 200, include: { tenant: { select: { name: true, slug: true } } } });
    let added = 0;
    for (const r of rows) {
      const id = await pushToSalesInbox(this.db, {
        email: r.email, phone: r.phone, name: r.name, company: r.company ?? r.tenant?.name ?? null, attribution: (r.attribution ?? null) as Attribution | null,
        remark: r.tenant ? `Started a free trial on the UBOS website (organization ${r.tenant.slug})` : 'Asked for a sign-up code on the UBOS website',
      });
      if (id) added++;
    }
    await appendAudit(p, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform', entityId: 'default', action: 'platform.sales_inbox_synced', newValue: { tried: rows.length, added } as Prisma.InputJsonValue });
    return { tried: rows.length, added, ...(await this.inbox()) };
  }
}

/** Routes: the public page-view beacon, and the owner panel's stats and own-CRM setting. */
export const SiteHitRoutes = controller({ prefix: 'public/track/site', create: (get) => new SiteHitController(get(DbService)) }, (r, c) => {
  r.post('hit', { status: 204 }, (req) => c.hit(req.body, req));
});
export const SiteOwnerRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new SiteOwnerController(get(DbService)) }, (r, c) => {
  r.get('site-stats', { console: 'visitors.view' }, (req) => c.stats(query(req, 'days')));
  r.get('sales-inbox', { console: 'leads.view' }, () => c.inbox());
  r.put('sales-inbox', { console: 'settings.manage' }, (req) => c.saveInbox(req.body));
  r.post('sales-inbox/sync', { console: 'leads.manage', status: 200 }, () => c.syncInbox());
});
