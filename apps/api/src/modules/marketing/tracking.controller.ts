import { BadRequestException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import type { Response } from 'express';
import { timingSafeEqual } from 'crypto';
import { DbService } from '../../common/db.service';
import { ctx } from '../../common/context';
import { emitEvent } from '../../common/events';
import { recordConsent } from '../../common/consent';
import { activity } from '../../common/lead-ops';
import { asTenant } from '../integration-runtime';
import { clickSig } from './campaign-sender';
import { controller, param, query } from '../../http/router';

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="font-family:Arial,sans-serif;background:#f4f3f8;margin:0;padding:40px 16px"><div style="max-width:440px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:center"><h1 style="font-size:20px">${esc(title)}</h1>${body}</div></body></html>`;
const sameSig = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Opens (pixel), clicks (signed redirect) and unsubscribes from campaign emails: /t/v1/:org/... */
export class CampaignTrackingController {
  private readonly log = new Logger('CampaignTracking');
  constructor(private db: DbService) {}

  /** The 1×1 open pixel. Always answers with the picture; unknown tokens are ignored. */
  async open(org: string, file: string, res: Response) {
    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('Cache-Control', 'no-store, private');
    try {
      await asTenant(this.db, org, () => this.db.tenant(async (tx) => {
        const r = await tx.emailRecipient.findUnique({ where: { token: file.replace(/\.gif$/, '') } });
        if (!r || r.status !== 'sent') return;
        await tx.emailRecipient.update({ where: { id: r.id }, data: { openCount: { increment: 1 }, ...(r.openedAt ? {} : { openedAt: new Date() }) } });
        if (!r.openedAt) {
          const lead = await tx.lead.findUnique({ where: { id: r.leadId }, select: { workspaceId: true } });
          await emitEvent(tx, ctx().tenant!.id, lead?.workspaceId ?? null, 'email.opened', { leadId: r.leadId, customerId: r.customerId, campaignId: r.campaignId });
        }
      }));
    } catch { /* never break the image */ }
    res.end(GIF);
  }

  /** A click: checked against its signature (so this can never send people to other sites), counted, then redirected. */
  async click(org: string, token: string, u: string, s: string, res: Response) {
    if (!u || !s || !/^https?:\/\//i.test(u) || !sameSig(clickSig(token, u), s)) throw new BadRequestException({ code: 'BAD_LINK', message: 'This link is not valid' });
    await asTenant(this.db, org, () => this.db.tenant(async (tx) => {
      const r = await tx.emailRecipient.findUnique({ where: { token } });
      if (!r) return;
      const first = !r.clickedAt;
      await tx.emailRecipient.update({ where: { id: r.id }, data: { clickCount: { increment: 1 }, ...(first ? { clickedAt: new Date() } : {}), ...(r.openedAt ? {} : { openedAt: new Date(), openCount: { increment: 1 } }) } });
      await tx.emailLinkClick.create({ data: { tenantId: r.tenantId, campaignId: r.campaignId, recipientId: r.id, url: u.slice(0, 2000) } });
      if (first) {
        const lead = await tx.lead.findUnique({ where: { id: r.leadId } });
        const c = await tx.emailCampaign.findUnique({ where: { id: r.campaignId }, select: { name: true } });
        if (lead) {
          await tx.leadActivity.create({ data: activity(lead, null, { type: 'message', remark: `Clicked a link in the email “${c?.name ?? ''}”: ${u.slice(0, 200)}`, data: { campaignId: r.campaignId, channel: 'email' } }) });
          await emitEvent(tx, r.tenantId, lead.workspaceId, 'email.clicked', { leadId: r.leadId, customerId: r.customerId, campaignId: r.campaignId, url: u });
        }
      }
    })).catch((e) => this.log.warn(`Click not recorded: ${e instanceof Error ? e.message : e}`));
    res.redirect(302, u);
  }

  /** Opening the link only asks (mail scanners open links); the button — or a mail app's one-click request — opts out. */
  askUnsubscribe(org: string, token: string) {
    return asTenant(this.db, org, async (t) => {
      const r = await this.db.tenant((tx) => tx.emailRecipient.findUnique({ where: { token } }));
      if (!r) return page('Link not valid', '<p>This unsubscribe link is not valid.</p>');
      if (r.unsubscribedAt) return page('You are unsubscribed', `<p>${esc(t.name)} will not send you these emails any more.</p>`);
      return page('Stop these emails?', `<p>${esc(t.name)} will no longer send you marketing emails at <b>${esc(r.email)}</b>.</p><form method="post"><button style="padding:10px 20px;font-size:15px;border-radius:8px;border:0;background:#5b3fd6;color:#fff">Unsubscribe</button></form>`);
    });
  }

  unsubscribe(org: string, token: string) {
    return asTenant(this.db, org, async (t) => {
      const done = await this.db.tenant(async (tx) => {
        const r = await tx.emailRecipient.findUnique({ where: { token } });
        if (!r) return false;
        if (!r.unsubscribedAt) {
          await tx.emailRecipient.update({ where: { id: r.id }, data: { unsubscribedAt: new Date() } });
          await tx.customer.update({ where: { id: r.customerId }, data: { emailOptOut: true } });
          await recordConsent(tx, { customerId: r.customerId, channel: 'email', granted: false, source: 'campaign_unsubscribe', syncFlags: false });
          const lead = await tx.lead.findUnique({ where: { id: r.leadId } });
          if (lead) await tx.leadActivity.create({ data: activity(lead, null, { type: 'message', remark: 'Unsubscribed from marketing emails', data: { campaignId: r.campaignId, channel: 'email' } }) });
          await this.db.audit(tx, { actorType: 'system', entity: 'customer', entityId: r.customerId, action: 'customer.opt_out_changed', newValue: { channel: 'email', optedOut: true, via: 'campaign unsubscribe' } });
        }
        return true;
      });
      return done ? page('You are unsubscribed', `<p>${esc(t.name)} will not send you marketing emails any more.</p>`) : page('Link not valid', '<p>This unsubscribe link is not valid.</p>');
    });
  }
}

/** Routes of CampaignTrackingController (Express). */
export const CampaignTrackingRoutes = controller({ prefix: 't/v1/:org', create: (get) => new CampaignTrackingController(get(DbService)) }, (r, c) => {
  r.get('o/:file', { manual: true }, (req, res) => c.open(param(req, 'org'), param(req, 'file'), res));
  r.get('c/:token', { manual: true }, (req, res) => c.click(param(req, 'org'), param(req, 'token'), query(req, 'u'), query(req, 's'), res));
  r.get('u/:token', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }, (req) => c.askUnsubscribe(param(req, 'org'), param(req, 'token')));
  r.post('u/:token', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }, (req) => c.unsubscribe(param(req, 'org'), param(req, 'token')));
});
