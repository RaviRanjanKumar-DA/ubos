import { BadRequestException, HttpException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import { contactInText, socialReplyMode, type SocialChannel } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { intakeLead } from '../../common/lead-intake';
import { live } from '../../common/live';
import { notify } from '../../common/notify';
import { decrypt } from '../../auth/crypto';
import { graph } from '../connected/providers';

/** One event from Meta's webhook (Messenger or Instagram): a message from a customer, or an echo of one we sent. */
export interface MetaMessagingEvent {
  sender?: { id?: string }; recipient?: { id?: string }; timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; is_deleted?: boolean; attachments?: { type?: string; payload?: { url?: string } }[] };
  postback?: { mid?: string; title?: string; payload?: string };
}
type Page = { id: string; tenantId: string; pageId: string; name: string; tokenEncrypted: string | null; workspaceId: string | null; igAccountId: string | null };

/**
 * Facebook Messenger and Instagram direct messages in the same inbox as WhatsApp. A chat is linked to the person's lead
 * as soon as they share a mobile number (or email when the organization identifies leads by email), or when staff
 * create the lead from the chat. Replies go out through the page, inside Meta's reply window.
 */
export class SocialInboxService {
  private readonly log = new Logger('SocialInbox');
  constructor(private db: DbService) {}

  /** Stores one incoming (or echoed) message; returns false when it was already stored. */
  async receive(page: Page, channel: SocialChannel, ev: MetaMessagingEvent) {
    const m = ev.message ?? (ev.postback ? { mid: ev.postback.mid, text: ev.postback.title } : null);
    if (!m?.mid || ev.message?.is_deleted) return false;
    const ours = channel === 'messenger' ? page.pageId : page.igAccountId;
    const echo = !!ev.message?.is_echo || (!!ours && ev.sender?.id === ours);
    const customerId = echo ? ev.recipient?.id : ev.sender?.id;
    if (!customerId) return false;
    const at = ev.timestamp ? new Date(ev.timestamp) : new Date();
    const att = ev.message?.attachments?.[0];
    const type = att ? (att.type === 'image' ? 'image' : att.type === 'audio' ? 'audio' : att.type === 'file' ? 'document' : 'other') : 'text';
    const text = m.text ?? (att ? `[${att.type ?? 'attachment'}]${att.payload?.url ? ` ${att.payload.url}` : ''}` : null);

    const prep = await this.db.tenant(async (tx) => {
      if (await tx.message.findFirst({ where: { waMessageId: m.mid }, select: { id: true } })) return null; // Meta retries: stored once
      let conv = await tx.conversation.findUnique({ where: { tenantId_channel_waId: { tenantId: page.tenantId, channel, waId: customerId } } });
      if (!conv) conv = await tx.conversation.create({ data: { tenantId: page.tenantId, channel, waId: customerId, accountId: ours ?? page.pageId, workspaceId: page.workspaceId } });
      return { conv, isNew: !conv.contactName };
    });
    if (!prep) return false;
    let { conv } = prep;
    // The person's name, once (best effort: the inbox works without it).
    if (prep.isNew && page.tokenEncrypted && !echo) {
      const fields = channel === 'messenger' ? 'first_name,last_name' : 'name,username';
      const p = await graph<{ first_name?: string; last_name?: string; name?: string; username?: string }>(`/${encodeURIComponent(customerId)}?fields=${fields}`, decrypt(page.tokenEncrypted)).catch(() => null);
      const name = p ? (channel === 'messenger' ? [p.first_name, p.last_name].filter(Boolean).join(' ') : p.name || (p.username ? `@${p.username}` : '')) : '';
      if (name) conv = await this.db.tenant((tx) => tx.conversation.update({ where: { id: conv.id }, data: { contactName: name.slice(0, 120) } }));
    }
    const r = await this.db.tenant(async (tx) => {
      // A customer who shares a mobile number (or email) becomes a lead in the page's business line.
      if (!echo && !conv.leadId && conv.workspaceId && text) {
        const found = contactInText(text);
        const byEmail = (await tx.organizationSetting.findFirst())?.leadIdentifier === 'email';
        if (byEmail ? found.email : found.mobile) {
          const res = await intakeLead(tx, page.tenantId, conv.workspaceId, {
            name: conv.contactName ?? (channel === 'instagram' ? 'Instagram contact' : 'Messenger contact'), mobile: found.mobile, email: found.email,
            source: channel === 'instagram' ? 'instagram' : 'facebook_messenger', remark: `${channel === 'instagram' ? 'Instagram' : 'Messenger'}: ${text}`,
            attribution: { utm_source: channel === 'instagram' ? 'instagram' : 'facebook', utm_medium: 'dm' },
          }, 'add_remark', channel === 'instagram' ? `Instagram (${page.name})` : `Messenger (${page.name})`);
          if (res.leadId) {
            const lead = await tx.lead.findUnique({ where: { id: res.leadId }, select: { ownerId: true } });
            conv = await tx.conversation.update({ where: { id: conv.id }, data: { leadId: res.leadId, customerId: res.customerId, assigneeId: conv.assigneeId ?? lead?.ownerId ?? null } });
          }
        }
      }
      const msg = await tx.message.create({ data: { tenantId: page.tenantId, conversationId: conv.id, direction: echo ? 'out' : 'in', type, body: text, waMessageId: m.mid, status: echo ? 'sent' : 'received', createdAt: at } });
      const newer = !echo && (!conv.lastInboundAt || at > conv.lastInboundAt);
      await tx.conversation.update({ where: { id: conv.id }, data: { ...(newer ? { lastInboundAt: at } : {}), ...(at > conv.lastMessageAt ? { lastMessageAt: at } : {}), ...(echo ? {} : { unread: { increment: 1 }, status: 'open' }) } });
      if (!echo && conv.leadId) {
        await tx.lead.update({ where: { id: conv.leadId }, data: { lastActivityAt: at } });
        await tx.sequenceEnrollment.updateMany({ where: { leadId: conv.leadId, status: 'active', sequence: { stopOnReply: true } }, data: { status: 'stopped', stopReason: 'customer replied' } });
      }
      if (!echo && conv.assigneeId) await notify(tx, [conv.assigneeId], { type: 'message', title: `New ${channel === 'instagram' ? 'Instagram' : 'Messenger'} message from ${conv.contactName ?? 'a customer'}`, body: (text ?? '').slice(0, 140), link: `/app/inbox?c=${conv.id}` });
      return { conv, msg };
    });
    live.publish(page.tenantId, { type: echo ? 'message.updated' : 'message.received', conversationId: r.conv.id, leadId: r.conv.leadId, userId: r.conv.assigneeId });
    return true;
  }

  /** A reply from the inbox: free for 24 hours after the customer's last message, then up to 7 days with Meta's human-agent tag. */
  async sendText(tenantId: string, conversationId: string, userId: string, text: string) {
    const { conv, page } = await this.db.tenant(async (tx) => {
      const conv = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } });
      const page = await tx.metaPage.findFirst({ where: { messaging: true, status: { not: 'disconnected' }, OR: [{ pageId: conv.accountId ?? '' }, { igAccountId: conv.accountId ?? '' }] } });
      return { conv, page };
    });
    if (!page?.tokenEncrypted) throw new BadRequestException({ code: 'PAGE_OFF', message: 'This page is no longer connected for messages (Integrations → Facebook pages)' });
    const mode = socialReplyMode(conv.lastInboundAt);
    if (mode === 'closed') throw new BadRequestException({ code: 'WINDOW_CLOSED', message: 'More than 7 days since the customer’s last message — Meta allows no reply until they write again' });
    const msg = await this.db.tenant((tx) => tx.message.create({ data: { tenantId, conversationId, direction: 'out', type: 'text', body: text, status: 'queued', userId } }));
    try {
      const out = await graph<{ message_id?: string }>(`/${page.pageId}/messages`, decrypt(page.tokenEncrypted), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { id: conv.waId }, message: { text }, ...(mode === 'response' ? { messaging_type: 'RESPONSE' } : { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }) }),
      }).catch((e) => { throw new HttpException({ code: 'META_REFUSED', message: `Facebook refused the message: ${e instanceof Error ? e.message : e}` }, 502); });
      const done = await this.db.tenant(async (tx) => {
        await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date(), unread: 0 } });
        return tx.message.update({ where: { id: msg.id }, data: { status: 'sent', waMessageId: out.message_id ?? null } });
      });
      live.publish(tenantId, { type: 'message.updated', conversationId });
      return done;
    } catch (e) {
      await this.db.tenant((tx) => tx.message.update({ where: { id: msg.id }, data: { status: 'failed', error: e instanceof Error ? e.message.slice(0, 300) : 'Failed' } }));
      throw e;
    }
  }
}
