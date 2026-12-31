import { BadRequestException } from '../../http/exceptions';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { BULK_LIMITS, fillOne, isMediaHeader, linkCode, normalizeMobile, pickTemplateVersion, waCannotSend, waProblem, waReason, waSendComponents, waStatus, waText, type WaExtras, type WaFileKind } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { activity } from '../../common/lead-ops';
import { intakeLead } from '../../common/lead-intake';
import { live } from '../../common/live';
import { publicFetch, readConfig, type IntegrationConfig } from '../integration-runtime';
import { leadValues } from '../../common/message-values';
import { Logger } from '../../common/logger';
import { storage } from '../../common/storage';
import { graphDownload, graphSend, graphUpload } from './graph';
import { emitEvent } from '../../common/events';
import { recordConsent } from '../../common/consent';

const WINDOW_MS = 24 * 3_600_000;
const STATUS_ORDER = ['queued', 'sent', 'delivered', 'read'];
const STOP = /^\s*(stop|unsubscribe|stop all|cancel|stop promotions|stop messages|band karo|बंद करें|बंद करो)\s*[.!]?\s*$/i;
const START = /^\s*(start|unstop|subscribe|चालू करें|चालू करो)\s*[.!]?\s*$/i;
/** Files from customers larger than this are not copied. */
export const MAX_IN = 25 * 1024 * 1024;
const MIN_FREE = 1024 * 1024 * 1024;

export const toWaId = (mobile: string) => mobile.replace(/[^\d]/g, '');
export const windowOpen = (lastInboundAt: Date | null) => !!lastInboundAt && Date.now() - lastInboundAt.getTime() < WINDOW_MS;
/** Whom to send to: the number, or WhatsApp's own id for people who hide their number. */
export const addressOf = (c: { waId: string; waUserId: string | null }) => (/^\d+$/.test(c.waId) ? { to: c.waId } : { recipient_type: 'individual', recipient: c.waUserId ?? c.waId });

interface WaMedia { id?: string; mime_type?: string; caption?: string; filename?: string }
interface WaMessage {
  from?: string; from_user_id?: string; id: string; timestamp?: string; type: string; text?: { body?: string }; button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  image?: WaMedia; video?: WaMedia; audio?: WaMedia; voice?: WaMedia; document?: WaMedia; sticker?: WaMedia;
  location?: { latitude?: number; longitude?: number; name?: string; address?: string }; contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[] }[];
  reaction?: { message_id?: string; emoji?: string }; context?: { id?: string };
  referral?: { source_url?: string; source_id?: string; source_type?: string; headline?: string; body?: string; ctwa_clid?: string };
  order?: { text?: string; product_items?: unknown };
}
interface WaStatus { id: string; status: string; type?: string; payment?: { reference_id?: string }; errors?: { code?: number; title?: string; message?: string }[]; pricing?: { billable?: boolean; category?: string } }
interface WaValue {
  contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string } }[]; messages?: WaMessage[]; statuses?: WaStatus[];
  message_template_id?: string | number; event?: string; reason?: string; rejection_info?: { reason?: string }; new_quality_score?: string; new_category?: string;
  user_preferences?: { wa_id?: string; category?: string; value?: string }[];
}
export interface WhoToTell { id: string; tenantId: string; channel: string; waId: string; waUserId: string | null; workspaceId: string | null; leadId: string | null; customerId: string | null; assigneeId: string | null; autoReplyAt: Date | null }

export type MessageTemplate = Prisma.MessageTemplateGetPayload<object>;
type Chat = Prisma.ConversationGetPayload<object>;
/** What the shop (8.25) adds to the chat. `cart` runs in the same transaction as the message. */
export interface ShopHooks {
  cart(tx: Tx, conv: Chat, messageId: string, order: { text?: string; product_items?: unknown }): Promise<string | null>;
  thank(conv: Chat, orderId: string): Promise<unknown>;
  paymentNews(referenceId: string): Promise<unknown>;
}

/** WhatsApp Cloud API: incoming messages and delivery statuses, replies, templates, broadcasts, opt-out. */
export class WhatsAppService {
  /** Set by the chatbot, so it can follow each customer message. */
  onCustomerMessage: ((conv: WhoToTell, text: string) => Promise<unknown>) | null = null;
  /** Automatic replies and sharing of chats (8.43). `answered`: the chatbot took this message. */
  afterMessage: ((conv: WhoToTell, m: { first: boolean; answered: boolean; stopped: boolean }) => Promise<unknown>) | null = null;
  /** A bulk message is in trouble as a whole (8.40). */
  onBulkTrouble: ((bulkId: string, why: string) => Promise<unknown>) | null = null;
  private readonly log = new Logger('WhatsApp');
  shop: ShopHooks | null = null;
  constructor(private db: DbService) {}

  async config(tx: Tx): Promise<IntegrationConfig | null> {
    const conn = await tx.integrationConnection.findFirst({ where: { key: 'whatsapp', workspaceId: null, status: 'active' } });
    return conn ? readConfig(conn.configEncrypted) : null;
  }

  /** Meta signs every webhook with the app secret (X-Hub-Signature-256); checked when the secret is set. */
  verifySignature(cfg: IntegrationConfig, raw: Buffer | undefined, header: string | undefined) {
    if (!cfg.values.appSecret) return true;
    if (!raw || !header?.startsWith('sha256=')) return false;
    const want = Buffer.from(`sha256=${createHmac('sha256', cfg.values.appSecret).update(raw).digest('hex')}`);
    const got = Buffer.from(header);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  /** One webhook body: new messages become conversations (and leads for new numbers), statuses update sent messages, and Meta's news about templates is noted. */
  async receive(tenantId: string, cfg: IntegrationConfig, body: unknown) {
    const changes = ((body as { entry?: { changes?: { field?: string; value?: WaValue }[] }[] })?.entry ?? []).flatMap((e) => e.changes ?? []);
    const out = { messages: 0, duplicates: 0, statuses: 0 };
    for (const ch of changes) {
      const v = ch.value ?? {};
      if (ch.field && ch.field !== 'messages') { await this.news(tenantId, ch.field, v); continue; }
      for (const m of v.messages ?? []) {
        // People may hide their number: then only WhatsApp's own id for them arrives.
        const who = v.contacts?.find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id));
        const from = m.from ?? who?.wa_id, userId = m.from_user_id ?? who?.user_id ?? null;
        if (!m.id || (!from && !userId)) continue;
        (await this.inbound(tenantId, cfg, m, from ? toWaId(from) : null, userId, who?.profile?.name ?? null)) ? out.messages++ : out.duplicates++;
      }
      for (const s of v.statuses ?? []) {
        if (s.type === 'payment') { if (s.payment?.reference_id) await this.shop?.paymentNews(String(s.payment.reference_id)); } else await this.status(tenantId, s);
        out.statuses++;
      }
    }
    return out;
  }

  /** What Meta tells besides messages: a template approved, refused or paused, and people who stopped marketing in WhatsApp itself. */
  private async news(tenantId: string, field: string, v: WaValue) {
    await this.db.tenant(async (tx) => {
      if (field === 'user_preferences') {
        for (const p of v.user_preferences ?? []) {
          if (!p.wa_id || p.category !== 'marketing_messages') continue;
          await this.setOptOut(tx, tenantId, 'whatsapp_marketing', toWaId(p.wa_id), p.value === 'stop', 'whatsapp_settings');
        }
        return;
      }
      const metaId = v.message_template_id ? String(v.message_template_id) : null;
      if (!metaId) return;
      const status = field === 'message_template_status_update' ? waStatus(v.event) : null;
      const data = field === 'message_template_status_update' && status ? { status, statusReason: status === 'approved' ? null : waReason(v.rejection_info?.reason || v.reason) || null }
        : field === 'message_template_quality_update' && v.new_quality_score ? { quality: String(v.new_quality_score).slice(0, 20) }
          : field === 'template_category_update' && ['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(String(v.new_category)) ? { category: String(v.new_category).toLowerCase() } : null;
      if (data) await tx.messageTemplate.updateMany({ where: { metaId, channel: 'whatsapp' }, data });
    });
  }

  /** Remembers (or forgets) that a number or address said stop. Kept apart from customers, because not everybody is one. */
  async setOptOut(tx: Tx, tenantId: string, channel: string, address: string, stop: boolean, source: string) {
    if (stop) await tx.messageOptOut.upsert({ where: { tenantId_channel_address: { tenantId, channel, address } }, create: { tenantId, channel, address, source }, update: {} });
    else await tx.messageOptOut.deleteMany({ where: { channel, address } });
  }

  /** The message in our own words: kind, text and file. */
  private read(m: WaMessage) {
    const file = m.image ?? m.video ?? m.audio ?? m.voice ?? m.document ?? m.sticker;
    const l = m.location;
    const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? file?.caption ?? m.document?.filename ?? null;
    const shown = text
      ?? (l ? [l.name, l.address, `https://maps.google.com/?q=${Number(l.latitude)},${Number(l.longitude)}`].filter(Boolean).join('\n') : null)
      ?? (m.contacts ? m.contacts.slice(0, 20).map((c) => `${c.name?.formatted_name ?? 'Contact'}: ${(c.phones ?? []).map((p) => p.phone).filter(Boolean).join(', ')}`).join('\n') : null);
    const type = ['text', 'button', 'interactive'].includes(m.type) ? 'text' : m.type === 'voice' ? 'audio' : ['image', 'document', 'audio', 'video', 'sticker', 'location', 'order'].includes(m.type) ? m.type : m.type === 'contacts' ? 'contact' : 'other';
    return { text, shown: shown?.slice(0, 5000) ?? null, type, file: file?.id ? file : null };
  }

  private async inbound(tenantId: string, cfg: IntegrationConfig, m: WaMessage, number: string | null, waUserId: string | null, profileName: string | null) {
    if (m.type === 'reaction' && m.reaction?.message_id) {
      const hit = await this.db.tenant(async (tx) => {
        const msg = await tx.message.findFirst({ where: { waMessageId: m.reaction!.message_id }, select: { id: true, conversationId: true } });
        if (msg) await tx.message.update({ where: { id: msg.id }, data: { reaction: m.reaction!.emoji?.slice(0, 16) || null } });
        return msg?.conversationId;
      });
      if (hit) live.publish(tenantId, { type: 'message.updated', conversationId: hit });
      return true;
    }
    const { text, shown, type, file } = this.read(m);
    const at = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
    const r = await this.db.tenant(async (tx) => {
      if (await tx.message.findFirst({ where: { waMessageId: m.id } })) return null; // Meta retries: stored once
      const waId = number ?? waUserId!;
      const mobile = number ? normalizeMobile(`+${number}`) ?? `+${number}` : null;
      let conv = await tx.conversation.findUnique({ where: { tenantId_channel_waId: { tenantId, channel: 'whatsapp', waId } } })
        ?? (waUserId ? await tx.conversation.findFirst({ where: { channel: 'whatsapp', waUserId } }) : null);
      const first = !conv?.lastInboundAt;
      // The number became known later, or WhatsApp's id did: the same chat goes on.
      if (conv && ((waUserId && conv.waUserId !== waUserId) || (number && conv.waId !== number))) conv = await tx.conversation.update({ where: { id: conv.id }, data: { ...(waUserId ? { waUserId } : {}), ...(number ? { waId: number } : {}) } });
      // Which advertisement or chat link the person came through.
      const code = first ? linkCode(text) : null;
      const link = code ? await tx.whatsAppLink.findFirst({ where: { code, isArchived: false } }) : null;
      if (link) await tx.whatsAppLink.update({ where: { id: link.id }, data: { chats: { increment: 1 } } });
      const ad = m.referral?.source_url || m.referral?.source_id ? { url: m.referral.source_url?.slice(0, 500) ?? null, id: m.referral.source_id?.slice(0, 80) ?? null, headline: m.referral.headline?.slice(0, 200) ?? null, body: m.referral.body?.slice(0, 500) ?? null } : null;
      const info = ad ? { adInfo: { kind: 'ad', ...ad } } : link ? { linkId: link.id, adInfo: { kind: 'link', headline: link.name } } : {};
      if (!conv || !conv.leadId) {
        // A new chat: the customer's open lead (or a new one in the chosen business line) is linked once.
        let leadId: string | null = conv?.leadId ?? null, customerId: string | null = conv?.customerId ?? null, workspaceId: string | null = conv?.workspaceId ?? null;
        const ws = link?.workspaceId ?? cfg.values.businessLine;
        if (ws && mobile) {
          const res = await intakeLead(tx, tenantId, ws, {
            name: profileName ?? `WhatsApp ${mobile}`, mobile, source: ad ? 'whatsapp_ad' : 'whatsapp', remark: shown ? `WhatsApp: ${shown}` : 'Started a WhatsApp chat',
            attribution: ad ? { utm_source: 'facebook', utm_medium: 'whatsapp_ad', utm_campaign: ad.headline ?? undefined, utm_content: ad.id ?? undefined, landing_page: ad.url ?? undefined } : link ? { utm_source: 'whatsapp_link', utm_campaign: link.name } : undefined,
          }, 'skip', ad ? 'WhatsApp advertisement' : 'WhatsApp');
          leadId = res.leadId ?? leadId; customerId = res.customerId ?? customerId; workspaceId = ws;
        } else workspaceId ??= ws ?? null;
        const lead = leadId ? await tx.lead.findUnique({ where: { id: leadId } }) : null;
        const data = { leadId, customerId, workspaceId, waUserId: waUserId ?? conv?.waUserId ?? null, contactName: profileName?.slice(0, 120) ?? conv?.contactName ?? null, assigneeId: conv?.assigneeId ?? lead?.ownerId ?? null, ...info };
        conv = conv ? await tx.conversation.update({ where: { id: conv.id }, data }) : await tx.conversation.create({ data: { tenantId, waId, ...data } });
      } else if (ad || link) conv = await tx.conversation.update({ where: { id: conv.id }, data: info });
      // WhatsApp gives whole seconds: messages of the same second keep the order in which they came.
      const twin = await tx.message.findFirst({ where: { conversationId: conv.id, direction: 'in', createdAt: { gte: at, lt: new Date(at.getTime() + 999) } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      const msg = await tx.message.create({ data: {
        tenantId, conversationId: conv.id, direction: 'in', type, body: shown, waMessageId: m.id, status: 'received', createdAt: twin ? new Date(twin.createdAt.getTime() + 1) : at, quotedId: m.context?.id ?? null,
        ...(file ? { mediaId: file.id, mediaType: file.mime_type?.split(';')[0].trim().toLowerCase().slice(0, 100) ?? null, mediaName: file.filename?.slice(0, 200) ?? null, mediaState: 'waiting' } : {}),
      } });
      const stop = !!text && STOP.test(text), start = !!text && START.test(text);
      // A late retry of an old message must not restart the 24-hour window.
      const newer = !conv.lastInboundAt || at > conv.lastInboundAt;
      await tx.conversation.update({ where: { id: conv.id }, data: {
        ...(newer ? { lastInboundAt: at } : {}), ...(at > conv.lastMessageAt ? { lastMessageAt: at } : {}), unread: { increment: 1 }, status: 'open', quiet: false,
        ...(!conv.waitingSince && !stop && !start ? { waitingSince: at, waitReminded: false } : {}),
      } });
      // An answer to the last bulk message counts for its report.
      const bulk = await tx.bulkMessageRecipient.findFirst({ where: { conversationId: conv.id, sentAt: { gte: new Date(at.getTime() - BULK_LIMITS.replyDays * 86_400_000) } }, orderBy: { sentAt: 'desc' }, select: { id: true, repliedAt: true } });
      if (bulk && !bulk.repliedAt) await tx.bulkMessageRecipient.update({ where: { id: bulk.id }, data: { repliedAt: at } });
      if (conv.leadId) await tx.lead.update({ where: { id: conv.leadId }, data: { lastActivityAt: at } });
      // A reply ends sequences that stop on reply.
      if (conv.leadId) {
        await tx.sequenceEnrollment.updateMany({ where: { leadId: conv.leadId, status: 'active', sequence: { stopOnReply: true } }, data: { status: 'stopped', stopReason: 'customer replied' } });
        await emitEvent(tx, tenantId, conv.workspaceId, 'whatsapp.received', { leadId: conv.leadId, customerId: conv.customerId, conversationId: conv.id, text: shown });
      }
      // Opt-out / opt-in words (also required by WhatsApp's business policy).
      if (stop || start) {
        await this.setOptOut(tx, tenantId, 'whatsapp', conv.waId, stop, 'whatsapp_reply');
        // A parent who replies STOP gets no more messages about their child (8.13).
        if (mobile) await tx.studentParent.updateMany({ where: { mobile }, data: { canMessage: start } });
        if (conv.customerId) {
          await tx.customer.update({ where: { id: conv.customerId }, data: { whatsappOptOut: stop } });
          await recordConsent(tx, { customerId: conv.customerId, channel: 'whatsapp', granted: start, source: 'whatsapp_reply', note: text!.slice(0, 40), syncFlags: false });
        }
        const lead = conv.leadId ? await tx.lead.findUnique({ where: { id: conv.leadId } }) : null;
        if (lead) await tx.leadActivity.create({ data: activity(lead, null, { type: 'remark', remark: stop ? 'Opted out of WhatsApp messages (replied STOP)' : 'Opted back in to WhatsApp messages', data: { via: 'whatsapp' } }) });
      }
      const cart = m.order && this.shop ? await this.shop.cart(tx, conv, msg.id, m.order) : null;
      return { conv, msg, cart, first, stopped: stop || start };
    });
    if (!r) return false;
    live.publish(tenantId, { type: 'message.received', conversationId: r.conv.id, leadId: r.conv.leadId, userId: r.conv.assigneeId });
    if (r.msg.mediaState) void this.fetchFile(cfg, r.msg.id).catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
    if (r.cart) await this.shop?.thank(r.conv, r.cart);
    const answered = !!(text && this.onCustomerMessage && (await this.onCustomerMessage(r.conv, text)));
    if (this.afterMessage) await this.afterMessage(r.conv, { first: r.first, answered: answered || !!r.cart, stopped: r.stopped }).catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
    return true;
  }

  /** Copies a customer's file to our own encrypted storage; WhatsApp keeps it for 7 days only. */
  async fetchFile(cfg: IntegrationConfig, messageId: string) {
    const m = await this.db.tenant((tx) => tx.message.findUnique({ where: { id: messageId } }));
    if (!m?.mediaId || m.mediaState !== 'waiting') return;
    const free = await storage.freeBytes();
    if (free !== null && free < MIN_FREE) return; // tried again later
    let data: Prisma.MessageUpdateInput;
    try {
      const file = await graphDownload(cfg, m.mediaId, MAX_IN);
      if (!file) data = { mediaState: 'too_big' };
      else {
        const key = `whatsapp/${m.tenantId}/${m.id}-${randomUUID()}`;
        await storage.put(key, file.data);
        data = { mediaState: 'stored', mediaKey: key, mediaType: file.type.slice(0, 100), mediaBytes: file.data.length };
      }
    } catch (e) {
      const old = Date.now() - m.createdAt.getTime() > 6 * 86_400_000;
      this.log.warn(`A file could not be copied: ${e instanceof Error ? e.message : e}`);
      data = { mediaState: old ? 'failed' : 'waiting', updatedAt: new Date() };
    }
    await this.db.tenant((tx) => tx.message.update({ where: { id: m.id }, data }));
    live.publish(m.tenantId, { type: 'message.updated', conversationId: m.conversationId });
  }

  private async status(tenantId: string, s: WaStatus) {
    const done = await this.db.tenant(async (tx) => {
      const msg = await tx.message.findFirst({ where: { waMessageId: s.id } });
      if (!msg) return null;
      const failed = s.status === 'failed';
      const err = s.errors?.[0];
      const price = s.pricing ? { ...(s.pricing.category ? { priceCategory: String(s.pricing.category).toLowerCase().slice(0, 40) } : {}), ...(typeof s.pricing.billable === 'boolean' ? { billable: s.pricing.billable } : {}) } : {};
      // Statuses can arrive out of order: only move forward (sent → delivered → read), failure always wins.
      const forward = failed || STATUS_ORDER.indexOf(s.status) > STATUS_ORDER.indexOf(msg.status);
      if (!forward && !Object.keys(price).length) return null;
      const error = failed ? err?.title ?? err?.message ?? 'Failed' : null;
      await tx.message.update({ where: { id: msg.id }, data: { ...price, ...(forward ? { status: s.status } : {}), ...(failed ? { error, errorCode: err?.code ?? null } : {}) } });
      if (failed && msg.broadcastId) await tx.bulkMessageRecipient.updateMany({ where: { messageId: msg.id }, data: { status: 'failed', error, errorCode: err?.code ?? null } });
      const problem = failed && err?.code ? waProblem(err.code, 9) : null;
      if (problem?.kind === 'opted_out') { const c = await tx.conversation.findUnique({ where: { id: msg.conversationId }, select: { waId: true } }); if (c) await this.setOptOut(tx, tenantId, 'whatsapp_marketing', c.waId, true, 'whatsapp_settings'); }
      return { conversationId: forward ? msg.conversationId : null, trouble: problem?.kind === 'stop' && msg.broadcastId ? { bulkId: msg.broadcastId, why: problem.text } : null };
    });
    if (done?.conversationId) live.publish(tenantId, { type: 'message.updated', conversationId: done.conversationId });
    if (done?.trouble) await this.onBulkTrouble?.(done.trouble.bulkId, done.trouble.why);
  }

  /**
   * A sign-in code with the organization's approved "authentication" template (Meta's format: the code in the body
   * and in the copy-code button). Not stored as a conversation message, so the code never shows in the inbox.
   */
  async sendAuthCode(cfg: IntegrationConfig, waId: string, template: string, language: string, code: string) {
    return graphSend(cfg, {
      to: waId, type: 'template',
      template: { name: template, language: { code: language }, components: [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ] },
    });
  }

  /** An approved template to a number that is not a lead's (parents of a student). The caller keeps its own log. */
  async sendTemplateTo(templateId: string, to: string, params: string[]) {
    const { cfg, t } = await this.db.tenant(async (tx) => ({ cfg: await this.config(tx), t: await tx.messageTemplate.findFirst({ where: { id: templateId, isArchived: false, channel: 'whatsapp' } }) }));
    if (!cfg || !t) throw new BadRequestException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected, or the template was removed' });
    return graphSend(cfg, { to: toWaId(to), ...(await this.templatePayload(cfg, { ...t, variables: params.map((p) => `text:${p}`) }, (f) => fillOne(f, {}))) });
  }

  /** The template part of a message to Meta, with heading, file and buttons. Refuses a template Meta does not allow now. */
  async templatePayload(cfg: IntegrationConfig, t: MessageTemplate, value: (fill: string) => string) {
    const extras = t.extras as unknown as WaExtras;
    const no = waCannotSend({ ...t, extras });
    if (no) throw new BadRequestException({ code: 'TEMPLATE_NOT_READY', message: no });
    const components = waSendComponents({ variables: t.variables, extras, paramNames: t.paramNames }, value, isMediaHeader(extras.header) ? { id: await this.headerFile(cfg, t), name: t.headerName } : null);
    return { type: 'template', template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) } };
  }

  private readonly uploading = new Map<string, Promise<string>>();
  /** The template's photo, video or document on WhatsApp's servers: put there again before Meta forgets it (30 days). */
  private headerFile(cfg: IntegrationConfig, t: MessageTemplate): Promise<string> {
    const phone = cfg.values.phoneNumberId ?? '';
    const fresh = (x: MessageTemplate) => x.headerMediaId && x.headerMediaPhone === phone && x.headerMediaAt && Date.now() - x.headerMediaAt.getTime() < 25 * 86_400_000;
    if (fresh(t)) return Promise.resolve(t.headerMediaId!);
    const key = `${t.id}:${phone}`;
    const running = this.uploading.get(key) ?? (async () => {
      const now = await this.db.tenant((tx) => tx.messageTemplate.findUniqueOrThrow({ where: { id: t.id } }));
      if (fresh(now)) return now.headerMediaId!;
      const id = await graphUpload(cfg, await storage.get(now.headerKey!), now.headerType!, now.headerName ?? 'file');
      await this.db.tenant((tx) => tx.messageTemplate.update({ where: { id: t.id }, data: { headerMediaId: id, headerMediaAt: new Date(), headerMediaPhone: phone } }));
      return id;
    })().finally(() => this.uploading.delete(key));
    this.uploading.set(key, running);
    return running;
  }

  /** A free-text reply: only inside the 24-hour window after the customer's last message (WhatsApp rule). */
  async sendText(tenantId: string, conversationId: string, userId: string | null, text: string, o: { answers?: string | null; auto?: boolean } = {}) {
    const { cfg, conv } = await this.db.tenant(async (tx) => ({ cfg: await this.config(tx), conv: await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } }) }));
    if (conv.channel === 'webchat') {
      const done = await this.db.tenant(async (tx) => {
        await tx.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: new Date(), unread: 0 } });
        return tx.message.create({ data: { tenantId, conversationId: conv.id, direction: 'out', type: 'text', body: text, status: 'sent', userId } });
      });
      live.publish(tenantId, { type: 'message.updated', conversationId: conv.id });
      return done;
    }
    if (!cfg) throw new BadRequestException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)' });
    if (!windowOpen(conv.lastInboundAt)) throw new BadRequestException({ code: 'WINDOW_CLOSED', message: 'More than 24 hours since the customer’s last message — send an approved template instead' });
    return this.deliver(tenantId, conv.id, userId, { type: 'text', body: text, quotedId: o.answers, ...(o.auto ? { keepUnread: true, stillWaiting: true } : {}) }, () => graphSend(cfg, { ...addressOf(conv), ...(o.answers ? { context: { message_id: o.answers } } : {}), type: 'text', text: { body: text, preview_url: true } }));
  }

  private async openChat(conversationId: string) {
    const { cfg, conv } = await this.db.tenant(async (tx) => ({ cfg: await this.config(tx), conv: await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } }) }));
    if (conv.channel !== 'whatsapp') throw new BadRequestException({ code: 'NOT_WHATSAPP', message: 'This works in WhatsApp chats only' });
    if (!cfg) throw new BadRequestException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)' });
    if (!windowOpen(conv.lastInboundAt)) throw new BadRequestException({ code: 'WINDOW_CLOSED', message: 'More than 24 hours since the customer’s last message — send an approved template instead' });
    return { cfg, conv };
  }

  /** A photo, video, voice message or document. Our own copy is encrypted like every file. */
  async sendFile(tenantId: string, conversationId: string, userId: string, f: { data: Buffer; name: string; kind: Exclude<WaFileKind, 'sticker'>; type: string; caption: string; answers?: string | null }) {
    const { cfg, conv } = await this.openChat(conversationId);
    const mediaId = await graphUpload(cfg, f.data, f.type, f.name);
    const key = `whatsapp/${tenantId}/out-${randomUUID()}`;
    await storage.put(key, f.data);
    const caption = f.kind === 'audio' ? '' : f.caption;
    return this.deliver(tenantId, conv.id, userId, { type: f.kind, body: caption || (f.kind === 'document' ? f.name : ''), quotedId: f.answers, media: { mediaId, mediaKey: key, mediaType: f.type, mediaName: f.name, mediaBytes: f.data.length, mediaState: 'stored' } },
      () => graphSend(cfg, { ...addressOf(conv), ...(f.answers ? { context: { message_id: f.answers } } : {}), type: f.kind, [f.kind]: { id: mediaId, ...(caption ? { caption } : {}), ...(f.kind === 'document' ? { filename: f.name } : {}) } }));
  }

  /** An emoji on a message; an empty one takes it away. */
  async react(tenantId: string, conversationId: string, messageId: string, emoji: string) {
    const { cfg, conv } = await this.openChat(conversationId);
    const msg = await this.db.tenant((tx) => tx.message.findFirst({ where: { id: messageId, conversationId } }));
    if (!msg?.waMessageId) throw new BadRequestException({ code: 'NOT_SENT', message: 'This message did not reach WhatsApp' });
    await graphSend(cfg, { ...addressOf(conv), type: 'reaction', reaction: { message_id: msg.waMessageId, emoji } });
    await this.db.tenant((tx) => tx.message.update({ where: { id: messageId }, data: { ourReaction: emoji || null } }));
    live.publish(tenantId, { type: 'message.updated', conversationId });
    return { ok: true };
  }

  /** A chatbot message with choices: up to three as buttons, up to ten as a list. Bots only answer customers, so the 24-hour window is open. */
  async sendBot(tenantId: string, conversationId: string, waId: string, text: string, options: string[]) {
    const { cfg, conv } = await this.db.tenant(async (tx) => ({ cfg: await this.config(tx), conv: await tx.conversation.findUnique({ where: { id: conversationId }, select: { waUserId: true } }) }));
    if (!cfg) return;
    const to = addressOf({ waId, waUserId: conv?.waUserId ?? null });
    const reply = options.map((title, i) => ({ id: `opt${i + 1}`, title }));
    const payload = !options.length ? { ...to, type: 'text', text: { body: text, preview_url: false } }
      : options.length <= 3 ? { ...to, type: 'interactive', interactive: { type: 'button', body: { text: text.slice(0, 1024) }, action: { buttons: reply.map((x) => ({ type: 'reply', reply: x })) } } }
        : { ...to, type: 'interactive', interactive: { type: 'list', body: { text }, action: { button: 'Choose', sections: [{ title: 'Choose', rows: reply.slice(0, 10).map((x) => ({ id: x.id, title: x.title.slice(0, 24) })) }] } } };
    return this.deliver(tenantId, conversationId, null, { type: 'text', body: text, options, keepUnread: true }, () => graphSend(cfg, payload));
  }

  /** A message with products or a bill to pay. Like every free message it needs an open 24-hour window. */
  async sendInteractive(tenantId: string, conv: { id: string; waId: string; waUserId: string | null; channel: string; lastInboundAt: Date | null }, userId: string | null, m: { type: string; body: string; interactive: Record<string, unknown> }) {
    const cfg = await this.db.tenant((tx) => this.config(tx));
    if (!cfg) throw new BadRequestException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)' });
    if (conv.channel !== 'whatsapp' || !windowOpen(conv.lastInboundAt)) throw new BadRequestException({ code: 'WINDOW_CLOSED', message: 'More than 24 hours since the customer’s last message. This can be sent once they write again.' });
    return this.deliver(tenantId, conv.id, userId, { type: m.type, body: m.body, keepUnread: !userId }, () => graphSend(cfg, { recipient_type: 'individual', ...addressOf(conv), type: 'interactive', interactive: m.interactive }));
  }

  /** What Meta knows about a payment request. Null when it cannot be asked just now. */
  async paymentState(cfg: IntegrationConfig, configName: string, referenceId: string): Promise<unknown> {
    const base = (cfg.values.apiBase || 'https://graph.facebook.com/v25.0').replace(/\/$/, '');
    const url = `${base}/${encodeURIComponent(cfg.values.phoneNumberId ?? '')}/payments/${encodeURIComponent(configName)}/${encodeURIComponent(referenceId)}`;
    const res = await publicFetch(url, { signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${cfg.values.accessToken ?? ''}` } }).catch(() => null);
    return res?.ok ? res.json().catch(() => null) : null;
  }

  /** An approved template with {{n}} placeholders filled from the lead; refused for customers who opted out. */
  async sendTemplate(tenantId: string, leadId: string, templateId: string, userId: string, broadcastId?: string) {
    const prep = await this.db.tenant(async (tx) => {
      const cfg = await this.config(tx);
      if (!cfg) throw new BadRequestException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)' });
      const chosen = await tx.messageTemplate.findFirst({ where: { id: templateId, isArchived: false } });
      if (!chosen) throw new BadRequestException({ code: 'TEMPLATE_NOT_FOUND', message: 'Choose an active template' });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId }, include: { customer: true } });
      // 6.2: the version of this template in the customer's language, when there is one.
      const t = lead.customer.language ? pickTemplateVersion(chosen, await tx.messageTemplate.findMany({ where: { channel: chosen.channel, name: chosen.name, isArchived: false } }), lead.customer.language) : chosen;
      if (!lead.customer.mobile) throw new BadRequestException({ code: 'NO_NUMBER', message: 'This lead has no mobile number' });
      if (lead.customer.whatsappOptOut) throw new BadRequestException({ code: 'OPTED_OUT', message: `${lead.customer.name} opted out of WhatsApp messages` });
      const [owner, org] = await Promise.all([lead.ownerId ? tx.user.findUnique({ where: { id: lead.ownerId }, select: { name: true } }) : null, tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } })]);
      const waId = toWaId(lead.customer.mobile);
      // The stop may be older than this customer record, for example after an erasure.
      if (await tx.messageOptOut.count({ where: { channel: 'whatsapp', address: waId } })) throw new BadRequestException({ code: 'OPTED_OUT', message: `${lead.customer.name} opted out of WhatsApp messages` });
      let conv = await tx.conversation.findUnique({ where: { tenantId_channel_waId: { tenantId, channel: 'whatsapp', waId } } });
      if (!conv) conv = await tx.conversation.create({ data: { tenantId, waId, leadId: lead.id, customerId: lead.customerId, workspaceId: lead.workspaceId, assigneeId: lead.ownerId } });
      else if (!conv.leadId) conv = await tx.conversation.update({ where: { id: conv.id }, data: { leadId: lead.id, customerId: lead.customerId, workspaceId: lead.workspaceId } });
      return { cfg, t, conv, values: leadValues(lead, owner?.name ?? null, org?.name ?? '') };
    });
    return this.sendPrepared(prep.cfg, prep.conv, prep.t, prep.values, { userId, broadcastId });
  }

  /** One template to one chat, its blanks filled from `values`. Used for single messages and for bulk messages (8.40). */
  async sendPrepared(cfg: IntegrationConfig, conv: { id: string; tenantId: string; waId: string; waUserId: string | null }, t: MessageTemplate, values: Record<string, string>, o: { userId: string | null; broadcastId?: string; bulk?: boolean }) {
    const value = (f: string) => fillOne(f, values);
    const payload = await this.templatePayload(cfg, t, value);
    const body = waText({ body: t.body, variables: t.variables, extras: t.extras as unknown as WaExtras }, value);
    return this.deliver(conv.tenantId, conv.id, o.userId, { type: 'template', body, templateName: t.name, broadcastId: o.broadcastId, bulk: o.bulk }, () => graphSend(cfg, { ...addressOf(conv), ...payload }));
  }

  /** Stores the message as queued, sends it, then records sent (with WhatsApp's id) or failed (with the reason). */
  private async deliver(tenantId: string, conversationId: string, userId: string | null, m: { type: string; body: string; templateName?: string; broadcastId?: string; options?: string[]; keepUnread?: boolean; stillWaiting?: boolean; bulk?: boolean; quotedId?: string | null; media?: Pick<Prisma.MessageUncheckedCreateInput, 'mediaId' | 'mediaKey' | 'mediaType' | 'mediaName' | 'mediaBytes' | 'mediaState'> }, send: () => Promise<string>) {
    const msg = await this.db.tenant((tx) => tx.message.create({ data: { tenantId, conversationId, direction: 'out', type: m.type, body: m.body, options: m.options ?? [], templateName: m.templateName ?? null, status: 'queued', userId, broadcastId: m.broadcastId ?? null, quotedId: m.quotedId ?? null, ...m.media } }));
    try {
      const waMessageId = await send();
      const done = await this.db.tenant(async (tx) => {
        const now = new Date();
        const c = await tx.conversation.findUnique({ where: { id: conversationId }, select: { waitingSince: true } });
        // A bulk message neither answers anybody nor moves the chat up in the inbox.
        const answers = !m.bulk && !m.stillWaiting && c?.waitingSince ? c.waitingSince : null;
        if (!m.bulk) await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: now, quiet: false, ...(m.keepUnread ? {} : { unread: 0 }), ...(answers ? { waitingSince: null, waitReminded: false } : {}) } });
        return tx.message.update({ where: { id: msg.id }, data: { status: 'sent', waMessageId, ...(answers && userId ? { answerSec: Math.max(0, Math.round((now.getTime() - answers.getTime()) / 1000)) } : {}) } });
      });
      live.publish(tenantId, { type: 'message.updated', conversationId });
      return done;
    } catch (e) {
      await this.db.tenant((tx) => tx.message.update({ where: { id: msg.id }, data: { status: 'failed', error: e instanceof Error ? e.message.slice(0, 300) : 'Failed' } }));
      throw e;
    }
  }
}
