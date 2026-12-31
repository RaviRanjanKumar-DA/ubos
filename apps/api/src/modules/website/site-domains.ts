import { Resolver, resolve4 } from 'dns/promises';
import { DOMAIN_TXT, LIVE_TENANT_STATUSES, SITE_LIMITS, cleanHost, dnsRecords, domainTxt, isOwnHost } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { appendAudit } from '@ubos/database';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { isDevMode } from '../../common/env';
import { Logger } from '../../common/logger';
import { publicFetch } from '../../common/ssrf';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { siteBase } from '../../common/addresses';

export type DomainKind = 'website' | 'landing';
type SiteDomain = Prisma.SiteDomainGetPayload<object>;
const RETRY_MS = 10 * 60_000, GIVE_UP_MS = 30 * 86_400_000, HTTPS_MS = 8000;

/** Test stand-ins (a DNS server and a web server on this computer) are read in development mode only. */
const dev = (k: string) => (isDevMode() ? process.env[k] : undefined);
function resolver() {
  const r = new Resolver({ timeout: 3000, tries: 2 });
  const own = dev('SITES_DNS');
  if (own) r.setServers([own]);
  return r;
}
/** Address of the server that serves the web app: SITES_IP, or looked up from the UBOS web address. */
export async function serverIps(): Promise<string[]> {
  const set = (process.env.SITES_IP ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return set.length ? set : resolve4(new URL(siteBase()).hostname).catch(() => []);
}

/**
 * Customers' own domains (8.9). A name goes live in three steps: the DNS records prove who owns it and point it here
 * (dns → waiting), the platform owner adds the name to the server with a certificate, and once https answers it is live.
 */
export class SiteDomains {
  private readonly log = new Logger('SiteDomains');
  private last = 0;
  constructor(private db: DbService, private mailer: Mailer) {}

  /** Domains of one website or landing page, with the records to type at the domain company. */
  async list(tx: Tx, kind: DomainKind, targetId: string) {
    const rows = await tx.siteDomain.findMany({ where: { kind, targetId, status: { not: 'off' } }, orderBy: { createdAt: 'asc' } });
    const ip = rows.length ? (await serverIps())[0] ?? '' : '';
    return rows.map((d) => ({ id: d.id, host: d.host, status: d.status, problem: d.problem, checkedAt: d.checkedAt, records: d.status === 'live' ? [] : dnsRecords(d.host, ip, d.token) }));
  }

  async add(tx: Tx, input: { kind: DomainKind; targetId: string; host: string; workspaceId: string }) {
    const host = cleanHost(input.host);
    if (!host) throw new BadRequestException({ code: 'BAD_DOMAIN', message: 'Enter a domain like yourcompany.in' });
    if (siteBase().startsWith('https:') && isOwnHost(host, siteBase())) throw new BadRequestException({ code: 'BAD_DOMAIN', message: 'Enter your own domain, not a UBOS address' });
    const mine = await tx.siteDomain.findMany({ where: { status: { not: 'off' } }, select: { host: true } });
    if (mine.some((d) => d.host === host)) throw new BadRequestException({ code: 'DOMAIN_USED', message: 'You already use this domain. Remove it there first.' });
    if (mine.length >= SITE_LIMITS.domains) throw new BadRequestException({ code: 'TOO_MANY_DOMAINS', message: `At most ${SITE_LIMITS.domains} domains` });
    const token = randomToken(18).replace(/[^A-Za-z0-9]/g, 'x').slice(0, 24);
    const d = await tx.siteDomain.create({ data: { tenantId: tenantId(), workspaceId: input.workspaceId, host, kind: input.kind, targetId: input.targetId, token, createdById: auth().userId } });
    await this.db.audit(tx, { workspaceId: input.workspaceId, entity: 'site_domain', entityId: d.id, action: 'site_domain.added', newValue: { host, kind: input.kind } });
    return d;
  }

  async remove(tx: Tx, d: SiteDomain) {
    // A name that never reached the server has nothing to take off it.
    await tx.siteDomain.update({ where: { id: d.id }, data: { status: 'off', ...(d.verifiedAt ? {} : { hostRemovedAt: new Date() }) } });
    await this.db.audit(tx, { workspaceId: d.workspaceId, entity: 'site_domain', entityId: d.id, action: 'site_domain.removed', newValue: { host: d.host } });
  }

  /** Looks at DNS and https once and moves the domain on. Runs outside a tenant: it must see who else holds the name. */
  async check(id: string): Promise<SiteDomain> {
    const p = this.db.platform;
    const found = await p.siteDomain.findUnique({ where: { id } });
    if (!found || found.status === 'off') throw new NotFoundException({ code: 'DOMAIN_NOT_FOUND', message: 'Domain not found' });
    let d: SiteDomain = found;
    if (d.status === 'dns') {
      const problem = await this.dnsProblem(d);
      if (problem) return p.siteDomain.update({ where: { id }, data: { checkedAt: new Date(), problem } });
      d = await this.verified(d);
    }
    if (d.status === 'waiting') {
      const problem = await this.httpsProblem(d.host);
      if (problem) return p.siteDomain.update({ where: { id }, data: { checkedAt: new Date(), problem } });
      d = await this.goLive(d);
    }
    return d;
  }

  private async dnsProblem(d: SiteDomain): Promise<string | null> {
    const r = resolver();
    const [txt, a, ips] = await Promise.all([r.resolveTxt(`${DOMAIN_TXT}.${d.host}`).catch(() => []), r.resolve4(d.host).catch(() => [] as string[]), serverIps()]);
    if (!txt.some((parts) => parts.join('').trim() === domainTxt(d.token))) return 'The TXT record is not there yet. DNS changes can take a few hours.';
    if (!a.length) return 'The A record is not there yet. DNS changes can take a few hours.';
    if (!a.some((ip) => ips.includes(ip))) return `The A record points to ${a.slice(0, 3).join(', ')}, not to UBOS.`;
    return null;
  }

  /** The owner of the DNS is the owner of the name: an older holder in another organization loses it. */
  private async verified(d: SiteDomain): Promise<SiteDomain> {
    const out = await this.db.platform.$transaction(async (tx) => {
      const old = await tx.siteDomain.findMany({ where: { host: d.host, id: { not: d.id }, status: { in: ['waiting', 'live'] } } });
      for (const o of old) {
        await tx.siteDomain.update({ where: { id: o.id }, data: { status: 'off', problem: 'The owner of this domain now uses it elsewhere', hostRemovedAt: new Date() } });
        await this.log1(tx, o, 'site_domain.lost');
      }
      const next = await tx.siteDomain.update({ where: { id: d.id }, data: { status: 'waiting', verifiedAt: new Date(), checkedAt: new Date(), problem: null } });
      await this.log1(tx, next, 'site_domain.verified');
      return next;
    });
    const t = await this.db.platform.tenant.findUnique({ where: { id: d.tenantId }, select: { name: true } });
    const owners = await this.db.platform.platformUser.findMany({ where: { isActive: true, role: { in: ['owner', 'admin'] } }, select: { email: true } });
    for (const o of owners) {
      await this.mailer.send(o.email, `Switch on ${d.host} for ${t?.name}`, `${t?.name} has pointed ${d.host} to UBOS.\n\nAdd it to the server with a certificate: Platform Console, Customer domains, shows how. It goes live by itself after that.`).catch(() => undefined);
    }
    return out;
  }

  /** Does the name open the web app over https with a good certificate? */
  private async httpsProblem(host: string): Promise<string | null> {
    const base = dev('SITES_CHECK_URL');
    const url = `${base ? `${base}/${host}` : `https://${host}`}/.well-known/ubos-site`;
    try {
      const res = await publicFetch(url, { signal: AbortSignal.timeout(HTTPS_MS), redirect: 'manual', headers: { Accept: 'application/json' } }, { allowPrivate: !!base });
      const body = (await res.text()).slice(0, 500);
      return res.ok && body.includes('"ubos-site"') && body.includes(`"${host}"`) ? null : 'The domain points here. UBOS is switching it on, usually within a day.';
    } catch { return 'The domain points here. UBOS is switching it on and getting its certificate, usually within a day.'; }
  }

  private goLive(d: SiteDomain): Promise<SiteDomain> {
    return this.db.platform.$transaction(async (tx) => {
      const next = await tx.siteDomain.update({ where: { id: d.id }, data: { status: 'live', liveAt: new Date(), checkedAt: new Date(), problem: null } });
      await tx.notification.create({ data: { tenantId: d.tenantId, userId: d.createdById, type: 'site_domain', title: `${d.host} is live`, body: 'Your site now opens on your own domain.', link: d.kind === 'website' ? '/app/website?tab=domain' : `/app/landing-pages/${d.targetId}` } });
      await this.log1(tx, next, 'site_domain.live');
      return next;
    });
  }

  private log1(tx: Prisma.TransactionClient, d: SiteDomain, action: string) {
    return appendAudit(tx, { tenantId: d.tenantId, actorType: 'system', actorId: null, ip: null, workspaceId: d.workspaceId, entity: 'site_domain', entityId: d.id, action, newValue: { host: d.host } });
  }

  /** From the minute timer: looks again at names that are not live yet, each at most every ten minutes, for a month. */
  async runDue(onlyTenantId?: string) {
    if (!onlyTenantId && Date.now() - this.last < 60_000) return;
    if (!onlyTenantId) this.last = Date.now();
    const old = new Date(Date.now() - RETRY_MS);
    const due = await this.db.platform.siteDomain.findMany({
      where: { status: { in: ['dns', 'waiting'] }, createdAt: { gte: new Date(Date.now() - GIVE_UP_MS) }, ...(onlyTenantId ? { tenantId: onlyTenantId } : { OR: [{ checkedAt: null }, { checkedAt: { lt: old } }] }) },
      orderBy: { checkedAt: { sort: 'asc', nulls: 'first' } }, take: 20, select: { id: true },
    });
    for (const d of due) await this.check(d.id).catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
  }

  /** Which live organization, website or landing page answers on this name. */
  async byHost(raw: string) {
    const host = cleanHost(raw);
    if (!host) return null;
    const d = await this.db.platform.siteDomain.findFirst({ where: { host, status: { in: ['waiting', 'live'] } } });
    if (!d) return null;
    const t = await this.db.platform.tenant.findUnique({ where: { id: d.tenantId }, select: { slug: true, status: true } });
    return t && LIVE_TENANT_STATUSES.includes(t.status) ? { org: t.slug, kind: d.kind as DomainKind, targetId: d.targetId } : null;
  }
}
