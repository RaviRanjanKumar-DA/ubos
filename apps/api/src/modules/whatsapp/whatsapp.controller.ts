import { SocialInboxService } from './social.service';
import { intakeLead } from '../../common/lead-intake';
import { fitsType, normalizeMobile, socialReplyMode, waFile } from '@ubos/shared';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { contact, fieldAccess } from '../../common/field-access';
import { toWaId, windowOpen, WhatsAppService } from './whatsapp.service';
import { controller, param, query } from '../../http/router';
import type { Request } from 'express';
import { StreamableFile } from '../../http/streamable';
import { notify } from '../../common/notify';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';

const Variable = z.string().regex(/^(name|mobile|city|owner|cf:[a-z][a-z0-9_]*|text:.{1,60})$/, 'Use name, mobile, city, owner, cf:<field> or text:<fixed text>');
const TemplateBody = z.object({
  name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Use the template name exactly as approved (lowercase, digits, _)'), language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default('en'),
  category: z.enum(['marketing', 'utility', 'authentication']).default('marketing'), body: z.string().trim().min(1).max(1024), variables: z.array(Variable).max(10).default([]),
});
const ListQuery = z.object({ view: z.enum(['mine', 'unassigned', 'all']).default('all'), q: z.string().trim().max(60).optional(), channel: z.enum(['all', 'whatsapp', 'messenger', 'instagram', 'webchat']).default('all'),
  filter: z.enum(['open', 'waiting', 'unread', 'closed', 'any']).default('any'), label: z.string().uuid().optional() });

/** Chats on leads in the person's scope, chats assigned to them, and unlinked chats for people who can assign. */
async function visibleChats(tx: Tx): Promise<Prisma.ConversationWhereInput> {
  const leads = await tx.lead.findMany({ where: await scopeFilter(tx, 'crm.whatsapp.chat'), select: { id: true }, take: 50_000 });
  return { OR: [{ leadId: { in: leads.map((l) => l.id) } }, { assigneeId: auth().userId }, ...(auth().permissions['crm.lead.assign'] ? [{ leadId: null }] : [])] };
}

/** One chat this person may open. */
export async function chatFor(tx: Tx, id: string) {
  const c = await tx.conversation.findFirst({ where: { AND: [await visibleChats(tx), { id }] } });
  if (!c) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Chat not found' });
  return c;
}

/** Shared WhatsApp inbox, chat on a lead, templates and broadcasts. */
export class WhatsAppController {
  constructor(private db: DbService, private wa: WhatsAppService, private social: SocialInboxService) {}

  /** A chat without a lead (Messenger / Instagram / website): staff enter the mobile (or email) and the lead is made and linked. */
  makeLead(id: string, body: unknown) {
    const input = parse(z.object({ name: z.string().trim().min(2).max(120), mobile: z.string().trim().max(20).optional().or(z.literal('')), email: z.string().trim().email().max(160).optional().or(z.literal('')) }), body);
    return this.db.tenant(async (tx) => {
      const conv = await chatFor(tx, id);
      if (conv.leadId) throw new BadRequestException({ code: 'HAS_LEAD', message: 'This chat already has a lead' });
      const ws = conv.workspaceId ?? auth().workspaceId;
      if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
      const source = conv.channel === 'instagram' ? 'instagram' : conv.channel === 'messenger' ? 'facebook_messenger' : conv.channel === 'webchat' ? 'website_chat' : 'whatsapp';
      const res = await intakeLead(tx, tenantId(), ws, { name: input.name, mobile: input.mobile || null, email: input.email || null, source, remark: `Lead made from a ${conv.channel} chat`, attribution: conv.channel === 'instagram' || conv.channel === 'messenger' ? { utm_source: conv.channel === 'instagram' ? 'instagram' : 'facebook', utm_medium: 'dm' } : undefined }, 'add_remark', `${conv.channel} chat`);
      if (res.outcome === 'rejected') throw new BadRequestException({ code: 'INVALID', message: res.errors.join('. ') });
      const lead = await tx.lead.findUnique({ where: { id: res.leadId! }, select: { ownerId: true } });
      await tx.conversation.update({ where: { id }, data: { leadId: res.leadId, customerId: res.customerId, workspaceId: ws, assigneeId: conv.assigneeId ?? lead?.ownerId ?? null } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'conversation', entityId: id, action: 'conversation.lead_made', newValue: { leadId: res.leadId, outcome: res.outcome } });
      return { leadId: res.leadId, outcome: res.outcome };
    });
  }

  // ── Quick replies (any channel) ──

  quickReplies() {
    return this.db.tenant((tx) => tx.quickReply.findMany({ where: { isArchived: false, OR: [{ workspaceId: null }, ...(auth().workspaceId ? [{ workspaceId: auth().workspaceId }] : [{ workspaceId: { in: auth().accessibleWorkspaceIds } }])] }, orderBy: { title: 'asc' } }));
  }

  addQuickReply(body: unknown) {
    const input = parse(z.object({ title: z.string().trim().min(2).max(60), body: z.string().trim().min(1).max(2000), allLines: z.boolean().default(false) }), body);
    if (!input.allLines && !auth().workspaceId) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    if (input.allLines && auth().permissions['crm.message.manage'] !== 'ORGANIZATION') throw new BadRequestException({ code: 'ORG_ONLY', message: 'Only organization admins can add replies for every business line' });
    return this.db.tenant(async (tx) => tx.quickReply.create({ data: { tenantId: tenantId(), workspaceId: input.allLines ? null : auth().workspaceId, title: input.title, body: input.body, createdById: auth().userId } }));
  }

  archiveQuickReply(id: string) {
    return this.db.tenant(async (tx) => {
      const q = await tx.quickReply.findUnique({ where: { id } });
      if (!q || (q.workspaceId && !auth().accessibleWorkspaceIds.includes(q.workspaceId))) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Reply not found' });
      await tx.quickReply.update({ where: { id }, data: { isArchived: true } });
      return { ok: true };
    });
  }

  list(query: unknown) {
    const q = parse(ListQuery, query);
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const where: Prisma.ConversationWhereInput = {
        AND: [await visibleChats(tx),
          q.channel === 'all' ? { channel: { in: ['whatsapp', 'webchat', 'messenger', 'instagram'] } } : { channel: q.channel },
          q.view === 'mine' ? { assigneeId: me } : q.view === 'unassigned' ? { assigneeId: null } : {},
          q.filter === 'open' ? { status: 'open' } : q.filter === 'closed' ? { status: 'closed' } : q.filter === 'waiting' ? { waitingSince: { not: null }, status: 'open' } : q.filter === 'unread' ? { unread: { gt: 0 } } : {},
          q.label ? { labelIds: { has: q.label } } : {},
          // Chats that hold only a bulk message would bury the real ones; a search still finds them.
          q.q ? {} : { quiet: false },
          q.q ? { OR: [{ waId: { contains: q.q.replace(/\D/g, '') || '§' } }, { contactName: { contains: q.q, mode: 'insensitive' } },
            ...(q.q.length >= 3 ? [{ id: { in: (await tx.message.findMany({ where: { body: { contains: q.q, mode: 'insensitive' }, type: { notIn: ['sms', 'email'] } }, orderBy: { createdAt: 'desc' }, take: 300, select: { conversationId: true } })).map((m) => m.conversationId) } }] : []),
            { leadId: { in: (await tx.lead.findMany({ where: { customer: { name: { contains: q.q, mode: 'insensitive' } } }, select: { id: true }, take: 200 })).map((l) => l.id) } }] } : {}],
      };
      const rows = await tx.conversation.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: 200 });
      return this.describe(tx, rows);
    });
  }

  thread(id: string, before?: unknown) {
    const older = typeof before === 'string' && !Number.isNaN(Date.parse(before)) ? new Date(before) : null;
    return this.db.tenant(async (tx) => {
      const conv = await chatFor(tx, id);
      const messages = await tx.message.findMany({ where: { conversationId: id, ...(older ? { createdAt: { lt: older } } : {}) }, orderBy: { createdAt: 'desc' }, take: 500 });
      messages.reverse();
      const notes = await tx.conversationNote.findMany({ where: { conversationId: id, ...(older ? { createdAt: { lt: older } } : {}) }, orderBy: { createdAt: 'asc' }, take: 200 });
      const quoted = new Map((await tx.message.findMany({ where: { conversationId: id, waMessageId: { in: messages.map((m) => m.quotedId).filter(Boolean) as string[] } }, select: { waMessageId: true, body: true, type: true, direction: true } })).map((m) => [m.waMessageId, m]));
      if (conv.unread && conv.assigneeId === auth().userId) await tx.conversation.update({ where: { id }, data: { unread: 0 } });
      const users = new Map((await tx.user.findMany({ where: { id: { in: [...messages.map((m) => m.userId), ...notes.map((n) => n.userId)].filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const [desc] = await this.describe(tx, [conv]);
      const answered = (qid: string | null) => { const q = qid ? quoted.get(qid) : null; return q ? { text: q.body, type: q.type, ours: q.direction === 'out' } : null; };
      return { ...desc, more: messages.length === 500, notes: notes.map((n) => ({ id: n.id, body: n.body, at: n.createdAt, by: users.get(n.userId) ?? null, mine: n.userId === auth().userId })), messages: messages.map((m) => ({ id: m.id, quoted: answered(m.quotedId), reaction: m.reaction, ourReaction: m.ourReaction, file: m.mediaState ? { state: m.mediaState, type: m.mediaType, name: m.mediaName, bytes: m.mediaBytes } : null, options: m.options, direction: m.direction, type: m.type, body: m.body, templateName: m.templateName, status: m.status, error: m.error, at: m.createdAt, by: m.userId ? users.get(m.userId) ?? null : null })) };
    });
  }

  async reply(id: string, body: unknown) {
    const { text, answers } = parse(z.object({ text: z.string().trim().min(1).max(4096), answers: z.string().uuid().optional() }), body);
    const { conv, quoted } = await this.db.tenant(async (tx) => ({ conv: await chatFor(tx, id), quoted: await this.quotedId(tx, id, answers) }));
    if (conv.channel === 'messenger' || conv.channel === 'instagram') return this.social.sendText(tenantId(), id, auth().userId, text);
    return this.wa.sendText(tenantId(), id, auth().userId, text, { answers: quoted });
  }

  /** WhatsApp's id of a message of this chat. */
  private async quotedId(tx: Tx, conversationId: string, messageId: string | undefined) {
    return messageId ? (await tx.message.findFirst({ where: { id: messageId, conversationId }, select: { waMessageId: true } }))?.waMessageId ?? null : null;
  }

  // ── Files, reactions, notes and labels (8.42) ──

  /** Sends a file: the raw bytes are the body, its name and the words with it are in the address. */
  async sendFile(id: string, req: Request, q: unknown) {
    const input = parse(z.object({ name: z.string().trim().min(3).max(200), caption: z.string().trim().max(1024).default(''), answers: z.string().uuid().optional() }), q);
    const name = input.name.replace(/[^\p{L}\p{N}._ ()-]/gu, '_').slice(-120);
    const f = waFile(name);
    if (!f) { req.resume(); throw new BadRequestException({ code: 'WRONG_FILE', message: 'WhatsApp takes photos (JPG, PNG), videos (MP4), sound files, PDF, Word, Excel, PowerPoint and text files' }); }
    const answers = await this.db.tenant(async (tx) => { await chatFor(tx, id); return this.quotedId(tx, id, input.answers); });
    const data = await readBody(req, f.maxMb * 1024 * 1024);
    if (!data.length || !fitsType(data, f.type)) throw new BadRequestException({ code: 'WRONG_FILE', message: 'The inside of this file does not fit its name. Choose the original file' });
    return this.wa.sendFile(tenantId(), id, auth().userId, { data, name, kind: f.kind, type: f.type, caption: input.caption, answers });
  }

  /** A file of the chat. Always sent as plain bytes to save, so nothing a stranger sent can run in our pages. */
  async file(id: string, messageId: string) {
    const m = await this.db.tenant(async (tx) => { await chatFor(tx, id); return tx.message.findFirst({ where: { id: messageId, conversationId: id, mediaState: 'stored' } }); });
    if (!m?.mediaKey) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'This file is not here' });
    return new StreamableFile(await storage.get(m.mediaKey), { type: 'application/octet-stream', disposition: 'attachment' });
  }

  async react(id: string, body: unknown) {
    const { messageId, emoji } = parse(z.object({ messageId: z.string().uuid(), emoji: z.string().max(16).regex(/^(\p{Extended_Pictographic}|\p{Emoji_Component})*$/u, 'Choose an emoji') }), body);
    await this.db.tenant((tx) => chatFor(tx, id));
    return this.wa.react(tenantId(), id, messageId, emoji);
  }

  /** Words for the team only. They live in a table of their own and are never sent. */
  addNote(id: string, body: unknown) {
    const input = parse(z.object({ body: z.string().trim().min(1).max(2000) }), body);
    return this.db.tenant(async (tx) => {
      const conv = await chatFor(tx, id);
      const n = await tx.conversationNote.create({ data: { tenantId: tenantId(), conversationId: id, body: input.body, userId: auth().userId } });
      if (conv.assigneeId) await notify(tx, [conv.assigneeId], { type: 'mention', title: `${auth().name} wrote a note on your chat`, body: input.body.slice(0, 200), link: `/app/inbox?c=${id}` });
      return { id: n.id };
    });
  }
  removeNote(id: string, noteId: string) {
    return this.db.tenant(async (tx) => {
      await chatFor(tx, id);
      const n = await tx.conversationNote.deleteMany({ where: { id: noteId, conversationId: id, userId: auth().userId } });
      if (!n.count) throw new NotFoundException({ code: 'NOTE_NOT_FOUND', message: 'You can delete your own notes only' });
      return { ok: true };
    });
  }
  setLabels(id: string, body: unknown) {
    const { labelIds } = parse(z.object({ labelIds: z.array(z.string().uuid()).max(20) }), body);
    return this.db.tenant(async (tx) => {
      const conv = await chatFor(tx, id);
      const ok = await tx.label.findMany({ where: { id: { in: labelIds }, isArchived: false, OR: [{ workspaceId: null }, ...(conv.workspaceId ? [{ workspaceId: conv.workspaceId }] : [])] }, select: { id: true } });
      await tx.conversation.update({ where: { id }, data: { labelIds: ok.map((l) => l.id) } });
      return { labelIds: ok.map((l) => l.id) };
    });
  }
  markUnread(id: string) {
    return this.db.tenant(async (tx) => { const c = await chatFor(tx, id); await tx.conversation.update({ where: { id }, data: { unread: Math.max(1, c.unread) } }); return { ok: true }; });
  }

  /** Writes first to a new number: the person becomes a lead (or is found), then gets an approved template. */
  async startChat(body: unknown) {
    const input = parse(z.object({ name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(8).max(20), templateId: z.string().uuid() }), body);
    const mobile = normalizeMobile(input.mobile);
    if (!mobile) throw new BadRequestException({ code: 'INVALID', message: 'Write a full mobile number' });
    if (!auth().permissions['crm.whatsapp.chat']) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const leadId = await this.db.tenant(async (tx) => {
      const ws = auth().workspaceId;
      if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
      const taken = () => new BadRequestException({ code: 'NOT_YOURS', message: 'A colleague already looks after this number' });
      const open = await tx.conversation.findUnique({ where: { tenantId_channel_waId: { tenantId: tenantId(), channel: 'whatsapp', waId: toWaId(mobile) } } });
      if (open && !(await tx.conversation.count({ where: { AND: [await visibleChats(tx), { id: open.id }] } }))) throw taken();
      const res = await intakeLead(tx, tenantId(), ws, { name: input.name, mobile, source: 'whatsapp', remark: 'We wrote first on WhatsApp' }, 'skip', 'WhatsApp');
      if (!res.leadId) throw new BadRequestException({ code: 'INVALID', message: res.errors.join('. ') });
      if (res.outcome === 'created') await tx.lead.update({ where: { id: res.leadId }, data: { ownerId: auth().userId, assignedAt: new Date() } });
      else if (!(await tx.lead.count({ where: { AND: [await scopeFilter(tx, 'crm.whatsapp.chat'), { id: res.leadId }] } }))) throw taken();
      return res.leadId;
    });
    const m = await this.wa.sendTemplate(tenantId(), leadId, input.templateId, auth().userId);
    return { conversationId: m.conversationId, leadId };
  }

  assign(id: string, body: unknown) {
    const { userId } = parse(z.object({ userId: z.string().uuid().nullable() }), body);
    return this.db.tenant(async (tx) => {
      const conv = await chatFor(tx, id);
      if (userId && !(await tx.user.findFirst({ where: { id: userId, isActive: true } }))) throw new BadRequestException({ code: 'INVALID_USER', message: 'Choose an active person' });
      await tx.conversation.update({ where: { id }, data: { assigneeId: userId } });
      await this.db.audit(tx, { workspaceId: conv.workspaceId, entity: 'conversation', entityId: id, action: 'conversation.assigned', oldValue: { assigneeId: conv.assigneeId }, newValue: { assigneeId: userId } });
      if (userId && userId !== conv.assigneeId) await notify(tx, [userId], { type: 'assignment', title: `${auth().name} gave you a chat`, link: `/app/inbox?c=${id}` });
      return { ok: true };
    });
  }

  setStatus(id: string, body: unknown) {
    const { status } = parse(z.object({ status: z.enum(['open', 'closed']) }), body);
    return this.db.tenant(async (tx) => { await chatFor(tx, id); await tx.conversation.update({ where: { id }, data: { status, ...(status === 'closed' ? { waitingSince: null, waitReminded: false, unread: 0 } : {}) } }); return { ok: true }; });
  }

  /** The lead's WhatsApp chat (by the customer's number) and what the person may do. */
  leadChat(id: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.whatsapp.chat'), { id }] }, include: { customer: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const conv = lead.customer.mobile ? await tx.conversation.findUnique({ where: { tenantId_channel_waId: { tenantId: tenantId(), channel: 'whatsapp', waId: toWaId(lead.customer.mobile) } } }) : null;
      const connected = !!(await this.wa.config(tx));
      return { connected, conversationId: conv?.id ?? null, windowOpen: windowOpen(conv?.lastInboundAt ?? null), optedOut: lead.customer.whatsappOptOut, hasNumber: !!lead.customer.mobile };
    });
  }

  async sendTemplate(id: string, body: unknown) {
    const { templateId } = parse(z.object({ templateId: z.string().uuid() }), body);
    await this.db.tenant(async (tx) => {
      if (!(await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.whatsapp.chat'), { id }] } }))) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    });
    return this.wa.sendTemplate(tenantId(), id, templateId, auth().userId);
  }

  // ── Templates ──

  templates(archived?: string) {
    return this.db.tenant(async (tx) => ({
      canManage: !!auth().permissions['crm.whatsapp.broadcast'],
      templates: await tx.messageTemplate.findMany({ where: { channel: 'whatsapp', isArchived: archived === 'true' }, orderBy: { name: 'asc' } }),
    }));
  }

  /** Templates are approved in WhatsApp Manager first; here they are registered with how their {{n}} are filled. */
  createTemplate(body: unknown) {
    const input = parse(TemplateBody, body);
    const n = Math.max(0, ...[...input.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
    if (n !== input.variables.length) throw new BadRequestException({ code: 'VARIABLES_MISMATCH', message: `The text has ${n} placeholder(s) — say what fills each one` });
    return this.db.tenant(async (tx) => {
      if (await tx.messageTemplate.findFirst({ where: { channel: 'whatsapp', name: input.name, language: input.language } })) throw new BadRequestException({ code: 'DUPLICATE_TEMPLATE', message: 'This template is already registered' });
      const t = await tx.messageTemplate.create({ data: { tenantId: tenantId(), createdById: auth().userId, ...input } });
      await this.db.audit(tx, { entity: 'message_template', entityId: t.id, action: 'message_template.created', newValue: { name: t.name, language: t.language } });
      return t;
    });
  }

  archiveTemplate(id: string, body: unknown) {
    const { isArchived } = parse(z.object({ isArchived: z.boolean() }), body);
    return this.db.tenant(async (tx) => {
      await tx.messageTemplate.update({ where: { id }, data: { isArchived } }).catch(() => { throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' }); });
      await this.db.audit(tx, { entity: 'message_template', entityId: id, action: isArchived ? 'message_template.archived' : 'message_template.restored' });
      return { ok: true };
    });
  }

  // ── Broadcasts ──

  /** Sends a template to many leads (in the person's scope). Opted-out customers and leads without a number are skipped. */
  async broadcast(body: unknown) {
    const input = parse(z.object({ name: z.string().trim().min(2).max(80), templateId: z.string().uuid(), leadIds: z.array(z.string().uuid()).min(1).max(1000) }), body);
    const { leads, b } = await this.db.tenant(async (tx) => {
      const leads = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.whatsapp.broadcast'), { id: { in: input.leadIds } }] }, include: { customer: true } });
      if (!(await tx.messageTemplate.findFirst({ where: { id: input.templateId, isArchived: false } }))) throw new BadRequestException({ code: 'TEMPLATE_NOT_FOUND', message: 'Choose an active template' });
      const b = await tx.broadcast.create({ data: { tenantId: tenantId(), templateId: input.templateId, name: input.name, total: leads.length, createdById: auth().userId } });
      return { leads, b };
    });
    let sent = 0, skipped = 0, failed = 0;
    const seen = new Set<string>();
    for (const l of leads) {
      const waId = l.customer.mobile ? toWaId(l.customer.mobile) : null;
      if (!waId || l.customer.whatsappOptOut || seen.has(waId)) { skipped++; continue; } // one message per person
      seen.add(waId);
      try { await this.wa.sendTemplate(tenantId(), l.id, input.templateId, auth().userId, b.id); sent++; } catch { failed++; }
    }
    return this.db.tenant(async (tx) => {
      const done = await tx.broadcast.update({ where: { id: b.id }, data: { sent, skipped, failed } });
      await this.db.audit(tx, { entity: 'broadcast', entityId: b.id, action: 'broadcast.sent', newValue: { name: input.name, total: leads.length, sent, skipped, failed } });
      return done;
    });
  }

  broadcasts() {
    return this.db.tenant((tx) => tx.broadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }));
  }

  // ── helpers ──

  private async describe(tx: Tx, rows: { id: string; channel: string; waId: string; contactName?: string | null; leadId: string | null; customerId: string | null; assigneeId: string | null; status: string; lastMessageAt: Date; lastInboundAt: Date | null; unread: number; workspaceId: string | null; labelIds: string[]; waitingSince: Date | null; adInfo: Prisma.JsonValue }[]) {
    const fa = await fieldAccess(tx);
    const [customers, users, lasts] = await Promise.all([
      tx.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId).filter(Boolean) as string[] } }, select: { id: true, name: true, whatsappOptOut: true } }),
      tx.user.findMany({ where: { id: { in: rows.map((r) => r.assigneeId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
      Promise.all(rows.map((r) => tx.message.findFirst({ where: { conversationId: r.id }, orderBy: { createdAt: 'desc' }, select: { body: true, direction: true, status: true, type: true } }))),
    ]);
    return rows.map((r, i) => {
      const c = customers.find((x) => x.id === r.customerId);
      return {
        id: r.id, channel: r.channel, phone: r.channel === 'whatsapp' && /^\d+$/.test(r.waId) ? contact(fa, 'mobile', `+${r.waId}`) : null, name: c?.name ?? r.contactName ?? (r.channel === 'webchat' ? 'Website visitor' : r.channel === 'messenger' ? 'Messenger contact' : r.channel === 'instagram' ? 'Instagram contact' : /^\d+$/.test(r.waId) ? contact(fa, 'mobile', `+${r.waId}`) ?? 'WhatsApp contact' : 'WhatsApp contact (number hidden)'), leadId: r.leadId, workspaceId: r.workspaceId, assigneeId: r.assigneeId,
        assigneeName: users.find((u) => u.id === r.assigneeId)?.name ?? null, status: r.status, unread: r.unread, labelIds: r.labelIds, waitingSince: r.waitingSince, cameFrom: r.adInfo, lastMessageAt: r.lastMessageAt,
        windowOpen: r.channel === 'webchat' || (r.channel === 'messenger' || r.channel === 'instagram' ? socialReplyMode(r.lastInboundAt) !== 'closed' : windowOpen(r.lastInboundAt)),
        replyMode: r.channel === 'messenger' || r.channel === 'instagram' ? socialReplyMode(r.lastInboundAt) : null, optedOut: !!c?.whatsappOptOut, last: lasts[i],
      };
    });
  }
}

/** Routes of WhatsAppController (Express). */
export const WhatsAppRoutes = controller({ prefix: 'api/v1', feature: 'module.whatsapp', create: (get) => new WhatsAppController(get(DbService), get(WhatsAppService), get(SocialInboxService)) }, (r, c) => {
  r.post('conversations/:id/lead', { perm: 'crm.lead.create' }, (req) => c.makeLead(param(req, 'id'), req.body));
  r.get('quick-replies', { perm: 'crm.whatsapp.chat' }, () => c.quickReplies());
  r.post('quick-replies', { perm: 'crm.message.manage' }, (req) => c.addQuickReply(req.body));
  r.post('quick-replies/:id/archive', { perm: 'crm.message.manage' }, (req) => c.archiveQuickReply(param(req, 'id')));
  r.get('conversations', { perm: 'crm.whatsapp.chat' }, (req) => c.list(query(req)));
  r.get('conversations/:id', { perm: 'crm.whatsapp.chat' }, (req) => c.thread(param(req, 'id'), query(req, 'before')));
  r.post('conversations/start', { perm: 'crm.lead.create' }, (req) => c.startChat(req.body));
  r.post('conversations/:id/file', { perm: 'crm.whatsapp.chat' }, (req) => c.sendFile(param(req, 'id'), req, query(req)));
  r.get('conversations/:id/messages/:messageId/file', { perm: 'crm.whatsapp.chat' }, (req) => c.file(param(req, 'id'), param(req, 'messageId')));
  r.post('conversations/:id/react', { perm: 'crm.whatsapp.chat' }, (req) => c.react(param(req, 'id'), req.body));
  r.post('conversations/:id/notes', { perm: 'crm.whatsapp.chat' }, (req) => c.addNote(param(req, 'id'), req.body));
  r.delete('conversations/:id/notes/:noteId', { perm: 'crm.whatsapp.chat' }, (req) => c.removeNote(param(req, 'id'), param(req, 'noteId')));
  r.put('conversations/:id/labels', { perm: 'crm.whatsapp.chat' }, (req) => c.setLabels(param(req, 'id'), req.body));
  r.post('conversations/:id/unread', { perm: 'crm.whatsapp.chat' }, (req) => c.markUnread(param(req, 'id')));
  r.post('conversations/:id/messages', { perm: 'crm.whatsapp.chat' }, (req) => c.reply(param(req, 'id'), req.body));
  r.post('conversations/:id/assign', { perm: 'crm.lead.assign' }, (req) => c.assign(param(req, 'id'), req.body));
  r.post('conversations/:id/status', { perm: 'crm.whatsapp.chat' }, (req) => c.setStatus(param(req, 'id'), req.body));
  r.get('leads/:id/whatsapp', { perm: 'crm.whatsapp.chat' }, (req) => c.leadChat(param(req, 'id')));
  r.post('leads/:id/whatsapp/template', { perm: 'crm.whatsapp.chat' }, (req) => c.sendTemplate(param(req, 'id'), req.body));
  r.get('message-templates', { perm: 'crm.whatsapp.chat' }, (req) => c.templates(query(req, 'archived')));
  r.post('message-templates', { perm: 'crm.whatsapp.broadcast' }, (req) => c.createTemplate(req.body));
  r.patch('message-templates/:id', { perm: 'crm.whatsapp.broadcast' }, (req) => c.archiveTemplate(param(req, 'id'), req.body));
  r.post('broadcasts', { perm: 'crm.whatsapp.broadcast' }, (req) => c.broadcast(req.body));
  r.get('broadcasts', { perm: 'crm.whatsapp.broadcast' }, () => c.broadcasts());
});
