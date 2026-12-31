import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { attributionFrom, cleanDomain, cleanUrl, hostAllowed, isNewVisit, TRACK, validVisitorId } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { notify } from '../../common/notify';
import { activity } from '../../common/lead-ops';
import { randomToken } from '../../auth/crypto';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { apiBase } from '../connected/providers';
import { controller, header, param, query } from '../../http/router';
import { ownOrigins, pagesBase } from '../../common/addresses';

const Domains = z.array(z.string().trim().max(253)).min(1).max(TRACK.maxDomains).transform((list, c) => {
  const out = [...new Set(list.map((d) => cleanDomain(d)))];
  if (out.some((d) => !d)) { c.addIssue({ code: 'custom', message: 'Enter website addresses like example.com', path: [] }); return z.NEVER; }
  return out as string[];
});
const SiteInput = z.object({ name: z.string().trim().min(2).max(80), domains: Domains });
const SitePatch = z.object({ name: z.string().trim().min(2).max(80).optional(), domains: Domains.optional(), isActive: z.boolean().optional() });
const VisitorsQuery = z.object({ siteId: z.string().uuid().optional(), known: z.enum(['1', '0']).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });
const ReportQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

const snippet = (org: string, key: string) => `<script src="${apiBase()}/public/track/${org}/${key}/t.js" async></script>`;
/** Most viewed pages: the same page with different campaign tags counts as one. */
function topPages(urls: string[]) {
  const count = new Map<string, number>();
  for (const u of urls) { const page = u.split('?')[0]; count.set(page, (count.get(page) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15).map(([url, views]) => ({ url, views }));
}
const hostOf = (u: string | null | undefined) => { try { return u ? new URL(u).host.toLowerCase() : null; } catch { return null; } };

/** The tracking script a business pastes on its website: one random visitor id per browser, a page view per page. */
function trackingScript(endpoint: string) {
  const web = [...new Set([pagesBase(), ...ownOrigins()])], api = apiBase();
  return `(function(){if(window.__ubosTrack)return;window.__ubosTrack=1;var E=${JSON.stringify(endpoint)},W=${JSON.stringify(web)},A=${JSON.stringify(api)},K='ubos_vid',v=null,last='';
try{v=localStorage.getItem(K)}catch(e){}
if(!v||!/^[A-Za-z0-9-]{16,64}$/.test(v)){v=(window.crypto&&crypto.randomUUID)?crypto.randomUUID():(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2));try{localStorage.setItem(K,v)}catch(e){}}
window.__ubosVid=v;
function send(){if(location.href===last)return;last=location.href;var b=JSON.stringify({vid:v,url:location.href,title:document.title,ref:document.referrer});try{if(navigator.sendBeacon&&navigator.sendBeacon(E,new Blob([b],{type:'text/plain'})))return}catch(e){}try{fetch(E,{method:'POST',body:b,headers:{'Content-Type':'text/plain'},keepalive:true,mode:'no-cors'})}catch(e){}}
function withVid(u){return u.indexOf('vid=')>-1?u:u+(u.indexOf('?')>-1?'&':'?')+'vid='+encodeURIComponent(v)}
function ours(u){for(var i=0;u&&i<W.length;i++)if(u.indexOf(W[i]+'/f/')===0||u.indexOf(W[i]+'/chat/')===0)return true;return false}
function tag(){var i,n=document.querySelectorAll('iframe[src],a[href]');for(i=0;i<n.length;i++){var el=n[i],at=el.tagName==='A'?'href':'src',u=el.getAttribute(at);if(ours(u)&&u.indexOf('vid=')<0)el.setAttribute(at,withVid(u))}
var fs=document.querySelectorAll('form[action]');for(i=0;i<fs.length;i++){var f=fs[i];if((f.getAttribute('action')||'').indexOf(A+'/public/forms/')===0&&!f.querySelector('input[name="_vid"]')){var h=document.createElement('input');h.type='hidden';h.name='_vid';h.value=v;f.appendChild(h)}}}
function go(){send();tag();if(window.MutationObserver)new MutationObserver(tag).observe(document.documentElement,{childList:true,subtree:true})}
var ps=history.pushState;history.pushState=function(){var r=ps.apply(this,arguments);setTimeout(send,0);return r};window.addEventListener('popstate',function(){setTimeout(send,0)});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',go);else go();})();`;
}

/** Public end of website tracking (6.4): the script and the page views it sends. No sign-in; checked by site domain. */
export class PublicTrackingController {
  constructor(private db: DbService) {}

  private site(tx: Tx, key: string) {
    return tx.trackingSite.findFirst({ where: { publicKey: key, isActive: true } });
  }

  script(org: string, key: string) {
    return asTenantWith('module.marketing', this.db, org, async () => {
      const s = await this.db.tenant((tx) => this.site(tx, key));
      if (!s) return '/* this tracking code is switched off */';
      return trackingScript(`${apiBase()}/public/track/${encodeURIComponent(org)}/${encodeURIComponent(key)}/pv`);
    });
  }

  /** One page view. Always answers 204 (the browser ignores the answer); bad or foreign page views are dropped. */
  async pageView(org: string, key: string, raw: unknown, origin: string | undefined, ua: string | undefined, ip: string) {
    let b: Record<string, unknown>;
    try { b = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>; } catch { return; }
    if (!b || typeof b !== 'object' || !validVisitorId(b.vid)) return;
    const url = cleanUrl(typeof b.url === 'string' ? b.url : null);
    if (!url) return;
    await asTenantWith('module.marketing', this.db, org, async (t) => {
      rateLimit(`track:${t.id}:${ip}`, 240);
      await this.db.tenant(async (tx) => {
        const site = await this.site(tx, key);
        if (!site || !hostAllowed(hostOf(url), site.domains)) return;
        if (origin && origin !== 'null' && !hostAllowed(hostOf(origin), site.domains)) return; // sent from a page on another website
        const at = new Date();
        const refUrl = typeof b.ref === 'string' && b.ref ? cleanUrl(b.ref) : null;
        const external = refUrl && !hostAllowed(hostOf(refUrl), site.domains) ? refUrl : null;
        const title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, TRACK.maxTitle) || null : null;
        let v = await tx.visitor.findFirst({ where: { vid: b.vid as string } });
        let newVisit = false;
        if (!v) {
          const q = Object.fromEntries(new URL(url).searchParams);
          v = await tx.visitor.create({ data: {
            tenantId: t.id, siteId: site.id, vid: b.vid as string, firstSeenAt: at, lastSeenAt: at, visits: 1, pageviews: 0, firstReferrer: external ? hostOf(external) : null, firstLanding: url,
            attribution: attributionFrom({ ...q, referrer: external ?? undefined, landing_page: url }) as Prisma.InputJsonValue, device: /Mobi|Android|iPhone/i.test(ua ?? '') ? 'mobile' : 'desktop',
          } });
        } else if (isNewVisit(v.lastSeenAt, at, Number(process.env.TRACK_VISIT_GAP_MS) || TRACK.visitGapMs)) {
          newVisit = true;
          const q = Object.fromEntries(new URL(url).searchParams);
          const had = Object.keys((v.attribution ?? {}) as object).some((k) => k.startsWith('utm_') || k.endsWith('clid'));
          const now = attributionFrom(q);
          v = await tx.visitor.update({ where: { id: v.id }, data: { visits: { increment: 1 }, ...(!had && Object.keys(now).length ? { attribution: { ...now, landing_page: url } as Prisma.InputJsonValue } : {}) } });
        }
        if (v.pageviews < TRACK.maxJourney) await tx.pageView.create({ data: { tenantId: t.id, visitorId: v.id, siteId: site.id, url, title, referrer: external, visitNo: v.visits, at } });
        await tx.visitor.update({ where: { id: v.id }, data: { lastSeenAt: at, pageviews: { increment: 1 } } });
        // A known lead is back on the website: its owner hears about it once per visit.
        if (newVisit && v.leadId) {
          const lead = await tx.lead.findFirst({ where: { id: v.leadId, deletedAt: null } });
          if (lead) {
            await tx.leadActivity.create({ data: activity(lead, null, { type: 'remark', remark: `Back on the website (visit ${v.visits}): ${title ?? url}`, data: { visitorId: v.id, url } }) });
            const c = await tx.customer.findUnique({ where: { id: lead.customerId }, select: { name: true } });
            if (lead.ownerId) await notify(tx, [lead.ownerId], { type: 'lead', title: `${c?.name ?? 'A lead'} is on your website again`, body: title ?? url, link: `/app/leads/${lead.id}` });
          }
        }
      });
    }).catch((e: unknown) => { if ((e as { status?: number })?.status === 429) throw e; });
  }
}

/** Routes of PublicTrackingController (Express). */
export const PublicTrackingRoutes = controller({ prefix: 'public/track', create: (get) => new PublicTrackingController(get(DbService)) }, (r, c) => {
  r.get(':org/:key/t.js', { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300' } }, (req) => c.script(param(req, 'org'), param(req, 'key')));
  r.post(':org/:key/pv', { status: 204 }, (req) => c.pageView(param(req, 'org'), param(req, 'key'), req.body, header(req, 'origin'), header(req, 'user-agent'), req.ip as string));
});

/** Website tracking set-up and the visitors seen (marketing.manage), and the website journey on a lead (crm.lead.view). */
export class WebsiteTrackingController {
  constructor(private db: DbService) {}

  private async mySite(tx: Tx, id: string) {
    const s = await tx.trackingSite.findFirst({ where: { id, workspaceId: auth().workspaceId } });
    if (!s) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Website not found' });
    return s;
  }

  sites() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.trackingSite.findMany({ where: { workspaceId: auth().workspaceId }, orderBy: { createdAt: 'asc' } });
      const since = new Date(Date.now() - 30 * 86400000);
      const counts = await Promise.all(rows.map(async (s) => ({
        visitors: await tx.visitor.count({ where: { siteId: s.id, lastSeenAt: { gte: since } } }),
        known: await tx.visitor.count({ where: { siteId: s.id, lastSeenAt: { gte: since }, leadId: { not: null } } }),
        pageviews: await tx.pageView.count({ where: { siteId: s.id, at: { gte: since } } }),
      })));
      const org = (await tx.tenant.findUnique({ where: { id: tenantId() }, select: { slug: true } }))!.slug;
      return rows.map((s, i) => ({ id: s.id, name: s.name, domains: s.domains, isActive: s.isActive, createdAt: s.createdAt, snippet: snippet(org, s.publicKey), last30: counts[i] }));
    });
  }

  create(body: unknown) {
    const input = parse(SiteInput, body);
    return this.db.tenant(async (tx) => {
      if ((await tx.trackingSite.count({ where: { workspaceId: auth().workspaceId } })) >= 20) throw new BadRequestException({ code: 'TOO_MANY', message: 'A business line can track up to 20 websites' });
      const s = await tx.trackingSite.create({ data: { tenantId: tenantId(), name: input.name, domains: input.domains, publicKey: randomToken(12), workspaceId: auth().workspaceId, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: auth().workspaceId, entity: 'tracking_site', entityId: s.id, action: 'tracking_site.created', newValue: input });
      return { id: s.id };
    });
  }

  update(id: string, body: unknown) {
    const input = parse(SitePatch, body);
    return this.db.tenant(async (tx) => {
      const s = await this.mySite(tx, id);
      await tx.trackingSite.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: auth().workspaceId, entity: 'tracking_site', entityId: id, action: 'tracking_site.updated', oldValue: { name: s.name, domains: s.domains, isActive: s.isActive }, newValue: input });
      return { ok: true };
    });
  }

  /** Most visited pages, where visitors come from, and how many became enquiries. */
  report(id: string, q: unknown) {
    const { days } = parse(ReportQuery, q);
    return this.db.tenant(async (tx) => {
      await this.mySite(tx, id);
      const since = new Date(Date.now() - days * 86400000);
      const [pages, refs, visitors, known, pageviews] = await Promise.all([
        tx.pageView.findMany({ where: { siteId: id, at: { gte: since } }, select: { url: true }, orderBy: { at: 'desc' }, take: 20000 }),
        tx.visitor.groupBy({ by: ['firstReferrer'], where: { siteId: id, firstSeenAt: { gte: since } }, _count: { _all: true }, orderBy: { _count: { firstReferrer: 'desc' } }, take: 10 }),
        tx.visitor.count({ where: { siteId: id, lastSeenAt: { gte: since } } }),
        tx.visitor.count({ where: { siteId: id, lastSeenAt: { gte: since }, leadId: { not: null } } }),
        tx.pageView.count({ where: { siteId: id, at: { gte: since } } }),
      ]);
      return {
        days, visitors, known, pageviews, conversionPct: visitors ? Math.round((known / visitors) * 1000) / 10 : 0,
        topPages: topPages(pages.map((p) => p.url)),
        referrers: refs.map((r) => ({ referrer: r.firstReferrer ?? 'Direct / unknown', visitors: r._count._all })),
      };
    });
  }

  /** Recent visitors of this business line's websites; known ones show their lead. */
  visitors(q: unknown) {
    const input = parse(VisitorsQuery, q);
    return this.db.tenant(async (tx) => {
      const sites = await tx.trackingSite.findMany({ where: { workspaceId: auth().workspaceId, ...(input.siteId ? { id: input.siteId } : {}) }, select: { id: true, name: true } });
      const rows = await tx.visitor.findMany({
        where: { siteId: { in: sites.map((s) => s.id) }, ...(input.known === '1' ? { leadId: { not: null } } : input.known === '0' ? { leadId: null } : {}) },
        orderBy: { lastSeenAt: 'desc' }, take: input.limit,
      });
      const lastPages = await Promise.all(rows.map((v) => tx.pageView.findFirst({ where: { visitorId: v.id }, orderBy: { at: 'desc' }, select: { url: true, title: true } })));
      const customers = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((v) => v.customerId).filter(Boolean) as string[] } }, select: { id: true, name: true, company: true } })).map((c) => [c.id, c]));
      const siteName = new Map(sites.map((s) => [s.id, s.name]));
      return rows.map((v, i) => ({
        id: v.id, site: siteName.get(v.siteId) ?? '', firstSeenAt: v.firstSeenAt, lastSeenAt: v.lastSeenAt, visits: v.visits, pageviews: v.pageviews, device: v.device,
        firstReferrer: v.firstReferrer, attribution: v.attribution, lastPage: lastPages[i], leadId: v.leadId, customer: v.customerId ? customers.get(v.customerId) ?? null : null,
      }));
    });
  }

  visitor(id: string) {
    return this.db.tenant(async (tx) => {
      const sites = (await tx.trackingSite.findMany({ where: { workspaceId: auth().workspaceId }, select: { id: true } })).map((s) => s.id);
      const v = await tx.visitor.findFirst({ where: { id, siteId: { in: sites } } });
      if (!v) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Visitor not found' });
      const pages = await tx.pageView.findMany({ where: { visitorId: v.id }, orderBy: { at: 'asc' }, select: { url: true, title: true, referrer: true, visitNo: true, at: true } });
      return { ...v, pages };
    });
  }

  /** Pages a lead's person saw on the website, before and after enquiring (lead page card). */
  journey(leadId: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [{ id: leadId }, await scopeFilter(tx, 'crm.lead.view')] }, select: { id: true, createdAt: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const visitors = await tx.visitor.findMany({ where: { leadId }, orderBy: { firstSeenAt: 'asc' } });
      const pages = await tx.pageView.findMany({ where: { visitorId: { in: visitors.map((v) => v.id) } }, orderBy: { at: 'asc' }, take: 300, select: { url: true, title: true, visitNo: true, at: true, referrer: true } });
      const first = visitors[0];
      return {
        enquiredAt: lead.createdAt,
        summary: first ? {
          firstSeenAt: first.firstSeenAt, firstReferrer: first.firstReferrer, firstLanding: first.firstLanding, attribution: first.attribution,
          visits: visitors.reduce((s, v) => s + v.visits, 0), pageviews: visitors.reduce((s, v) => s + v.pageviews, 0),
          beforeEnquiry: pages.filter((p) => p.at <= lead.createdAt).length, lastSeenAt: visitors.reduce((m, v) => (v.lastSeenAt > m ? v.lastSeenAt : m), first.lastSeenAt),
        } : null,
        pages,
      };
    });
  }
}

/** Routes of WebsiteTrackingController (Express). */
export const WebsiteTrackingRoutes = controller({ prefix: 'api/v1/tracking', feature: 'module.marketing', create: (get) => new WebsiteTrackingController(get(DbService)) }, (r, c) => {
  r.get('sites', { perm: 'marketing.manage' }, () => c.sites());
  r.post('sites', { perm: 'marketing.manage' }, (req) => c.create(req.body));
  r.patch('sites/:id', { perm: 'marketing.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.get('sites/:id/report', { perm: 'marketing.manage' }, (req) => c.report(param(req, 'id'), query(req)));
  r.get('visitors', { perm: 'marketing.manage' }, (req) => c.visitors(query(req)));
  r.get('visitors/:id', { perm: 'marketing.manage' }, (req) => c.visitor(param(req, 'id')));
  r.get('lead/:leadId', { perm: 'crm.lead.view' }, (req) => c.journey(param(req, 'leadId')));
});
