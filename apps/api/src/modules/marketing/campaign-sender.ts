import { Logger } from '../../common/logger';
import { LIVE_TENANT_STATUSES, renderEmail, validateEmailBlocks, withUtm } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { contextStore, type TenantInfo } from '../../common/context';
import { licensed } from '../../common/auth-for';
import { keyedHash } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { decideEmailTest, emailVariants } from './ab';

const API = () => (process.env.API_PUBLIC_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const BATCH = 100;
export const clickSig = (token: string, url: string) => keyedHash(`click:${token}:${url}`).slice(0, 20);
export const trackBase = (slug: string) => `${API()}/t/v1/${slug}`;

/**
 * Sends campaign emails that are due, in batches, for every organization (every CAMPAIGN_TICK_MS, default 30 s).
 * Each email gets tracked links, an open pixel and a one-click unsubscribe link and header. A permanent refusal
 * from the mail server marks the address bounced, so later campaigns skip it.
 */
export class CampaignSender {
  private readonly log = new Logger('Campaigns');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  constructor(private db: DbService, private mailer: Mailer) {}

  onModuleInit() {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => { this.runAll().catch((e) => this.log.error(e instanceof Error ? e.message : e)); }, Number(process.env.CAMPAIGN_TICK_MS ?? 30_000));
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async runAll() {
    if (this.busy) return;
    this.busy = true;
    try {
      const tenants = await this.db.platform.tenant.findMany({ where: { status: { in: LIVE_TENANT_STATUSES } } });
      for (const t of tenants) {
        const info: TenantInfo = { id: t.id, slug: t.slug, name: t.name, status: t.status };
        await contextStore.run({ traceId: `campaigns-${Date.now()}`, ip: null, tenant: info }, () => this.runTenant(info));
      }
    } finally { this.busy = false; }
  }

  /** "Send now": starts sending at once instead of waiting for the next tick. */
  runTenantAs(t: TenantInfo) {
    return contextStore.run({ traceId: `campaigns-now-${Date.now()}`, ip: null, tenant: t }, () => this.runTenant(t));
  }

  private readonly running = new Set<string>();

  /** Sends what is due for one organization. One run per organization at a time, so nobody gets an email twice. */
  async runTenant(t: TenantInfo) {
    if (this.running.has(t.id)) return;
    this.running.add(t.id);
    try { await this.sendDue(t); } finally { this.running.delete(t.id); }
  }

  private async sendDue(t: TenantInfo) {
    if (!(await licensed(this.db, 'module.marketing'))) return;
    const now = new Date();
    const campaigns = await this.db.tenant((tx) => tx.emailCampaign.findMany({ where: { status: { in: ['scheduled', 'sending'] } } }));
    for (const c of campaigns) {
      // 7.1: an A/B test whose waiting time is over picks its winner; held-back people are queued with it.
      if (c.abStatus === 'testing' && c.abDecideAt && c.abDecideAt <= now) {
        const r = await this.db.tenant(async (tx) => {
          const out = await decideEmailTest(tx, c, 'auto');
          if (out) await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'email_campaign', entityId: c.id, action: 'email_campaign.ab_winner', newValue: { winner: out.winner, chosenBy: 'auto', confidence: out.confidence, released: out.released } });
          return out;
        });
        if (r) { c.abStatus = 'decided'; c.abWinner = r.winner; }
      }
      const due = await this.db.tenant((tx) => tx.emailRecipient.findMany({ where: { campaignId: c.id, status: 'queued', sendAt: { lte: now } }, orderBy: { sendAt: 'asc' }, take: BATCH }));
      if (due.length && c.status === 'scheduled') await this.db.tenant((tx) => tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'sending', startedAt: c.startedAt ?? now } }));
      const { blocks } = validateEmailBlocks(c.blocks);
      const versions = new Map(emailVariants(c.abVariants).map((v) => [v.key, { subject: v.subject, preheader: v.preheader ?? c.preheader, blocks: v.blocks ? validateEmailBlocks(v.blocks).blocks : blocks }]));
      const content = (variant: string | null) => (variant && versions.get(variant)) || { subject: c.subject, preheader: c.preheader, blocks };
      const customers = new Map((await this.db.tenant((tx) => tx.customer.findMany({ where: { id: { in: due.map((r) => r.customerId) } }, select: { id: true, name: true, city: true, emailOptOut: true, erasedAt: true } }))).map((x) => [x.id, x]));
      for (const r of due) {
        const cu = customers.get(r.customerId);
        if (!cu || cu.emailOptOut || cu.erasedAt) { await this.db.tenant((tx) => tx.emailRecipient.update({ where: { id: r.id }, data: { status: 'skipped', error: 'opted out before sending' } })); continue; }
        const base = trackBase(t.slug);
        const unsub = `${base}/u/${r.token}`;
        const v = content(r.variant);
        const { html, text } = renderEmail(v.blocks, {
          org: t.name, brandColor: c.brandColor, preheader: v.preheader ?? undefined, person: { name: cu.name, city: cu.city },
          wrapLink: (u) => { const full = withUtm(u, c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)); return `${base}/c/${r.token}?u=${encodeURIComponent(full)}&s=${clickSig(r.token, full)}`; },
          openPixelUrl: `${base}/o/${r.token}.gif`, unsubscribeUrl: unsub,
        });
        try {
          await this.mailer.send(r.email, v.subject.replace(/\{\{\s*first_name\s*\}\}/gi, cu.name.split(/\s+/)[0] ?? ''), text, undefined, {
            html, fromName: t.name, headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'X-UBOS-Campaign': c.id },
          });
          await this.db.tenant((tx) => tx.emailRecipient.update({ where: { id: r.id }, data: { status: 'sent', sentAt: new Date() } }));
        } catch (e) {
          const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
          const permanent = /\b5\d\d\b|no such user|mailbox unavailable|does not exist|rejected/i.test(msg);
          await this.db.tenant((tx) => tx.emailRecipient.update({ where: { id: r.id }, data: { status: permanent ? 'bounced' : 'failed', error: msg } }));
        }
      }
      const left = await this.db.tenant((tx) => tx.emailRecipient.count({ where: { campaignId: c.id, status: { in: ['queued', 'held'] } } }));
      if (!left) await this.db.tenant((tx) => tx.emailCampaign.updateMany({ where: { id: c.id, status: { in: ['scheduled', 'sending'] } }, data: { status: 'sent', finishedAt: new Date() } }));
    }
  }
}
