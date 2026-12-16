import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { resolvePermissions, CHAT_MAX_BODY, CHAT_MAX_FILE_BYTES, chatFileAllowed, cleanFileName, dmKey, jitsiRoomUrl } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, contextStore, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter, ticketScope } from '../../common/scope';
import { notify } from '../../common/notify';
import { live } from '../../common/live';
import { storage } from '../../common/storage';
import { randomToken } from '../../auth/crypto';
import { controller, param, query } from '../../http/router';

/**
 * Team chat (slice 5.15). Every person in the organization can chat; what they see follows their access:
 *  - business-line channels: everyone with access to that business line (made automatically);
 *  - team channels: the members of the team (made automatically);
 *  - groups: only their members; direct messages: the two people;
 *  - a chat about a lead, customer or ticket: whoever can see that record (checked on every call).
 * Messages are never deleted: a removed message is hidden from the chat and kept for the record.
 */
type Channel = Prisma.ChatChannelGetPayload<object>;
const RECORD_TYPES = ['lead', 'customer', 'ticket'] as const;
type RecordType = (typeof RECORD_TYPES)[number];

const NewGroup = z.object({ name: z.string().trim().min(2).max(60), topic: z.string().trim().max(300).optional(), memberIds: z.array(z.string().uuid()).max(200).default([]), workspaceId: z.string().uuid().nullable().optional() });
const EditGroup = z.object({
  name: z.string().trim().min(2).max(60).optional(), topic: z.string().trim().max(300).nullable().optional(),
  addMemberIds: z.array(z.string().uuid()).max(200).optional(), removeMemberIds: z.array(z.string().uuid()).max(200).optional(), archived: z.boolean().optional(),
});
const Dm = z.object({ userId: z.string().uuid() });
const RecordChat = z.object({ type: z.enum(RECORD_TYPES), id: z.string().uuid() });
const Send = z.object({ body: z.string().trim().min(1).max(CHAT_MAX_BODY), mentionIds: z.array(z.string().uuid()).max(30).default([]), replyToId: z.string().uuid().optional() });
const EditMsg = z.object({ body: z.string().trim().min(1).max(CHAT_MAX_BODY) });
const Page = z.object({ before: z.coerce.date().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
const EDIT_WINDOW_MS = 24 * 3600_000;

export const jitsiBase = () => process.env.JITSI_BASE_URL || 'https://meet.jit.si';
export const newJitsiRoom = () => jitsiRoomUrl(jitsiBase(), ctx().tenant?.slug ?? 'ubos', randomToken(12));

export class ChatController {
  constructor(private db: DbService) {}

  /** My channels with unread counts. Business-line and team channels are made the first time someone looks. */
  channels() {
    return this.db.tenant(async (tx) => {
      await this.ensureAutoChannels(tx);
      const list = await this.myChannels(tx);
      return this.describe(tx, list);
    });
  }

  /** Unread messages and mentions, for the menu badge and the Android app. */
  unread() {
    return this.db.tenant(async (tx) => chatUnread(tx));
  }

  /** People I can message or mention: active users of the organization. */
  people() {
    return this.db.tenant((tx) => tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }));
  }

  createGroup(body: unknown) {
    const input = parse(NewGroup, body);
    const a = auth();
    if (input.workspaceId && !a.accessibleWorkspaceIds.includes(input.workspaceId)) throw new ForbiddenException({ code: 'WORKSPACE_FORBIDDEN', message: 'No access to this business line' });
    return this.db.tenant(async (tx) => {
      const ids = await this.activeUsers(tx, [a.userId, ...input.memberIds]);
      const ch = await tx.chatChannel.create({ data: { tenantId: tenantId(), kind: 'group', name: input.name, topic: input.topic ?? null, workspaceId: input.workspaceId ?? null, createdById: a.userId } });
      await tx.chatMember.createMany({ data: ids.map((userId) => ({ tenantId: tenantId(), channelId: ch.id, userId, addedById: a.userId })) });
      await this.system(tx, ch, `${a.name} made the group “${input.name}”`);
      await notify(tx, ids, { type: 'chat', title: `${a.name} added you to the group “${input.name}”`, link: `/app/chat?c=${ch.id}` });
      await this.db.audit(tx, { entity: 'chat_channel', entityId: ch.id, action: 'chat.group_created', newValue: { name: input.name, members: ids.length } });
      return (await this.describe(tx, [ch]))[0];
    });
  }

  /** Rename, change members or archive a group: its creator or a user manager. Anyone may leave a group. */
  editGroup(id: string, body: unknown) {
    const input = parse(EditGroup, body);
    const a = auth();
    return this.db.tenant(async (tx) => {
      const ch = await this.channel(tx, id);
      if (ch.kind !== 'group') throw new BadRequestException({ code: 'NOT_A_GROUP', message: 'Only groups can be changed' });
      const leavingOnly = !input.name && input.topic === undefined && !input.addMemberIds?.length && input.archived === undefined && input.removeMemberIds?.length === 1 && input.removeMemberIds[0] === a.userId;
      if (!leavingOnly && ch.createdById !== a.userId && !a.permissions['org.user.manage']) throw new ForbiddenException({ code: 'NOT_GROUP_OWNER', message: 'Only the person who made the group can change it' });
      const data: Prisma.ChatChannelUpdateInput = {};
      if (input.name) data.name = input.name;
      if (input.topic !== undefined) data.topic = input.topic;
      if (input.archived !== undefined) data.isArchived = input.archived;
      if (Object.keys(data).length) await tx.chatChannel.update({ where: { id }, data });
      for (const userId of await this.activeUsers(tx, input.addMemberIds ?? [])) {
        await tx.chatMember.upsert({ where: { channelId_userId: { channelId: id, userId } }, create: { tenantId: tenantId(), channelId: id, userId, addedById: a.userId }, update: { isMember: true, leftAt: null, addedById: a.userId } });
      }
      if (input.addMemberIds?.length) await notify(tx, input.addMemberIds, { type: 'chat', title: `${a.name} added you to the group “${ch.name}”`, link: `/app/chat?c=${id}` });
      if (input.removeMemberIds?.length) await tx.chatMember.updateMany({ where: { channelId: id, userId: { in: input.removeMemberIds } }, data: { isMember: false, leftAt: new Date() } });
      if (leavingOnly) await this.system(tx, ch, `${a.name} left the group`);
      await this.db.audit(tx, { entity: 'chat_channel', entityId: id, action: 'chat.group_changed', newValue: { ...input } as Prisma.InputJsonObject });
      return { ok: true };
    });
  }

  members(id: string) {
    return this.db.tenant(async (tx) => {
      const ch = await this.channel(tx, id);
      if (ch.kind !== 'group' && ch.kind !== 'dm') return { members: null, kind: ch.kind }; // open to everyone with access
      const rows = await tx.chatMember.findMany({ where: { channelId: id, isMember: true, leftAt: null } });
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true } });
      return { kind: ch.kind, members: users };
    });
  }

  /** Opens (or starts) a direct conversation with one person. */
  dm(body: unknown) {
    const { userId } = parse(Dm, body);
    const a = auth();
    if (userId === a.userId) throw new BadRequestException({ code: 'SELF_DM', message: 'Choose someone else' });
    return this.db.tenant(async (tx) => {
      if (!(await this.activeUsers(tx, [userId])).length) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Person not found' });
      const key = dmKey(a.userId, userId);
      let ch = await tx.chatChannel.findFirst({ where: { kind: 'dm', dmKey: key } });
      if (!ch) {
        ch = await tx.chatChannel.create({ data: { tenantId: tenantId(), kind: 'dm', dmKey: key, createdById: a.userId } });
        await tx.chatMember.createMany({ data: [a.userId, userId].map((u) => ({ tenantId: tenantId(), channelId: ch!.id, userId: u })) });
      }
      return (await this.describe(tx, [ch]))[0];
    });
  }

  /** Opens (or starts) the team's chat about a lead, customer or ticket; only people who can see the record get in. */
  record(body: unknown) {
    const { type, id } = parse(RecordChat, body);
    return this.db.tenant(async (tx) => {
      const label = await this.recordLabel(tx, type, id);
      if (!label) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Not found or not in your access' });
      let ch = await tx.chatChannel.findFirst({ where: { kind: 'record', recordType: type, recordId: id } });
      ch ??= await tx.chatChannel.create({ data: { tenantId: tenantId(), kind: 'record', recordType: type, recordId: id, name: label, createdById: auth().userId } });
      return (await this.describe(tx, [ch]))[0];
    });
  }

  messages(id: string, query: unknown) {
    const { before, limit } = parse(Page, query);
    return this.db.tenant(async (tx) => {
      const ch = await this.channel(tx, id);
      const rows = await tx.chatMessage.findMany({ where: { channelId: ch.id, ...(before ? { createdAt: { lt: before } } : {}) }, orderBy: { createdAt: 'desc' }, take: limit });
      const names = await this.names(tx, rows.flatMap((m) => [m.userId, ...m.mentionIds]));
      const replies = await tx.chatMessage.findMany({ where: { id: { in: rows.map((r) => r.replyToId).filter(Boolean) as string[] } }, select: { id: true, userId: true, body: true, removedAt: true } });
      const replyNames = await this.names(tx, replies.map((r) => r.userId));
      return {
        channel: (await this.describe(tx, [ch]))[0],
        messages: rows.reverse().map((m) => {
          const r = m.replyToId ? replies.find((x) => x.id === m.replyToId) : null;
          return {
            id: m.id, kind: m.kind, userId: m.userId, user: names.get(m.userId) ?? '?', at: m.createdAt, editedAt: m.editedAt,
            removed: !!m.removedAt, body: m.removedAt ? null : m.body, mentions: m.mentionIds.map((x) => ({ id: x, name: names.get(x) ?? '?' })),
            file: m.fileKey && !m.removedAt ? { name: m.fileName, mime: m.fileMime, bytes: m.fileBytes } : null,
            meetingUrl: m.removedAt ? null : m.meetingUrl,
            replyTo: r ? { id: r.id, user: replyNames.get(r.userId) ?? '?', body: r.removedAt ? null : (r.body ?? '').slice(0, 140) } : null,
            mine: m.userId === auth().userId,
          };
        }),
        hasMore: rows.length === limit,
      };
    });
  }

  send(id: string, body: unknown) {
    const input = parse(Send, body);
    return this.db.tenant(async (tx) => {
      const ch = await this.writable(tx, id);
      if (input.replyToId && !(await tx.chatMessage.count({ where: { id: input.replyToId, channelId: id } }))) throw new BadRequestException({ code: 'INVALID_REPLY', message: 'That message is not in this chat' });
      const mentionIds = (await this.activeUsers(tx, input.mentionIds)).filter((x) => x !== auth().userId);
      const m = await this.post(tx, ch, { kind: 'text', body: input.body, mentionIds, replyToId: input.replyToId ?? null });
      return { id: m.id, at: m.createdAt };
    });
  }

  /** Shares a file (raw body; ?name=). Pictures, PDF, office files, audio, MP4; up to 10 MB; stored encrypted. */
  async upload(id: string, nameQ: string | undefined, caption: string | undefined, req: Request) {
    const mime = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    const declared = Number(req.headers['content-length'] ?? 0);
    const early = chatFileAllowed(mime, declared || 1);
    if (early) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: early });
    await this.db.tenant((tx) => this.writable(tx, id));
    const data = await readBody(req, CHAT_MAX_FILE_BYTES);
    const bad = chatFileAllowed(mime, data.length);
    if (bad) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: bad });
    const key = `${tenantId()}/chat/${id}/${randomToken(16)}`;
    await storage.put(key, data);
    return this.db.tenant(async (tx) => {
      const ch = await this.writable(tx, id);
      const m = await this.post(tx, ch, { kind: 'file', body: caption?.trim().slice(0, 500) || null, fileKey: key, fileName: cleanFileName(nameQ ?? 'file'), fileMime: mime, fileBytes: data.length });
      return { id: m.id, bytes: data.length };
    });
  }

  async file(id: string, res: Response) {
    const m = await this.db.tenant(async (tx) => {
      const row = await tx.chatMessage.findUnique({ where: { id } });
      if (!row?.fileKey || row.removedAt) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
      await this.channel(tx, row.channelId);
      return row;
    });
    const data = await storage.get(m.fileKey!);
    const inline = /^(image\/(png|jpeg|webp|gif)|application\/pdf|audio\/|video\/mp4)/.test(m.fileMime ?? '');
    res.setHeader('Content-Type', m.fileMime ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${m.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(data);
  }

  /** Starts a video meeting in the chat: a fresh Jitsi room (free, no account) posted for everyone in it. */
  meeting(id: string) {
    return this.db.tenant(async (tx) => {
      const ch = await this.writable(tx, id);
      const url = newJitsiRoom();
      const m = await this.post(tx, ch, { kind: 'meeting', body: `${auth().name} started a video meeting`, meetingUrl: url });
      return { id: m.id, meetingUrl: url };
    });
  }

  /** Own messages can be corrected for 24 hours. */
  edit(id: string, body: unknown) {
    const input = parse(EditMsg, body);
    return this.db.tenant(async (tx) => {
      const m = await this.ownMessage(tx, id);
      if (m.kind !== 'text') throw new BadRequestException({ code: 'NOT_EDITABLE', message: 'Only text messages can be edited' });
      if (Date.now() - m.createdAt.getTime() > EDIT_WINDOW_MS) throw new BadRequestException({ code: 'TOO_LATE', message: 'Messages can be edited for 24 hours' });
      await tx.chatMessage.update({ where: { id }, data: { body: input.body, editedAt: new Date() } });
      await this.db.audit(tx, { entity: 'chat_message', entityId: id, action: 'chat.message_edited', oldValue: { body: m.body }, newValue: { body: input.body } });
      live.publish(tenantId(), { type: 'chat.message', channelId: m.channelId });
      return { ok: true };
    });
  }

  /** Removes a message from the chat (own, or anyone's for a user manager). It is kept, hidden, for the record. */
  remove(id: string) {
    return this.db.tenant(async (tx) => {
      const m = await tx.chatMessage.findUnique({ where: { id } });
      if (!m) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message not found' });
      await this.channel(tx, m.channelId);
      if (m.userId !== auth().userId && !auth().permissions['org.user.manage']) throw new ForbiddenException({ code: 'NOT_YOURS', message: 'You can remove only your own messages' });
      if (!m.removedAt) await tx.chatMessage.update({ where: { id }, data: { removedAt: new Date(), removedById: auth().userId } });
      await this.db.audit(tx, { entity: 'chat_message', entityId: id, action: 'chat.message_removed', oldValue: { by: m.userId } });
      live.publish(tenantId(), { type: 'chat.message', channelId: m.channelId });
      return { ok: true };
    });
  }

  read(id: string) {
    return this.db.tenant(async (tx) => {
      const ch = await this.channel(tx, id);
      await this.mark(tx, ch.id, new Date());
      return { ok: true };
    });
  }

  // ── access ──

  /** Channels I can see right now. */
  private async myChannels(tx: Tx): Promise<Channel[]> {
    const a = auth();
    const mine = await tx.chatMember.findMany({ where: { userId: a.userId }, select: { channelId: true, isMember: true, leftAt: true } });
    const memberOf = mine.filter((m) => m.isMember && !m.leftAt).map((m) => m.channelId);
    const followed = mine.map((m) => m.channelId);
    const rows = await tx.chatChannel.findMany({
      where: {
        OR: [
          { kind: 'workspace', workspaceId: { in: a.accessibleWorkspaceIds } },
          ...(a.teamId ? [{ kind: 'team', teamId: a.teamId }] : []),
          { kind: { in: ['group', 'dm'] }, id: { in: memberOf } },
          { kind: 'record', id: { in: followed } },
        ],
      },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    });
    const out: Channel[] = [];
    for (const c of rows) if (c.kind !== 'record' || (await this.recordLabel(tx, c.recordType as RecordType, c.recordId!))) out.push(c);
    return out;
  }

  private async canSee(tx: Tx, c: Channel): Promise<boolean> {
    const a = auth();
    switch (c.kind) {
      case 'workspace': return !!c.workspaceId && a.accessibleWorkspaceIds.includes(c.workspaceId);
      case 'team': return !!c.teamId && a.teamId === c.teamId;
      case 'group': case 'dm': return !!(await tx.chatMember.count({ where: { channelId: c.id, userId: a.userId, isMember: true, leftAt: null } }));
      case 'record': return !!(await this.recordLabel(tx, c.recordType as RecordType, c.recordId!));
      default: return false;
    }
  }

  private async channel(tx: Tx, id: string) {
    const c = /^[0-9a-f-]{36}$/i.test(id) ? await tx.chatChannel.findUnique({ where: { id } }) : null;
    if (!c || !(await this.canSee(tx, c))) throw new NotFoundException({ code: 'CHANNEL_NOT_FOUND', message: 'Chat not found' });
    return c;
  }

  private async writable(tx: Tx, id: string) {
    const c = await this.channel(tx, id);
    if (c.isArchived) throw new BadRequestException({ code: 'CHANNEL_ARCHIVED', message: 'This group is archived' });
    return c;
  }

  /**
   * The record's name when this person may see it, else null. Access is judged in the record's own business line
   * (as on the lead page), whichever business line is selected at the top.
   */
  private async recordLabel(tx: Tx, type: RecordType, id: string): Promise<string | null> {
    if (type === 'lead') {
      const l = await tx.lead.findUnique({ where: { id }, select: { workspaceId: true } });
      if (!l) return null;
      return inWorkspace(l.workspaceId, async () => {
        if (!auth().permissions['crm.lead.view']) return null;
        const v = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id }] }, select: { customer: { select: { name: true } } } });
        return v ? `Lead: ${v.customer.name}` : null;
      });
    }
    if (type === 'customer') {
      const c = await tx.customer.findFirst({ where: { id, mergedIntoId: null }, select: { name: true, code: true, leads: { select: { workspaceId: true } } } });
      if (!c) return null;
      if (auth().assignments.some((x) => x.workspaceId === null) && (await inWorkspace(null, async () => auth().permissions['crm.customer.view'] === 'ORGANIZATION'))) return `Customer: ${c.name} (${c.code})`;
      for (const ws of [...new Set(c.leads.map((l) => l.workspaceId))]) {
        const ok = await inWorkspace(ws, async () => !!auth().permissions['crm.customer.view'] && !!(await tx.lead.count({ where: { AND: [await scopeFilter(tx, 'crm.customer.view'), { customerId: id }] } })));
        if (ok) return `Customer: ${c.name} (${c.code})`;
      }
      return null;
    }
    const t = await tx.ticket.findUnique({ where: { id }, select: { workspaceId: true } });
    if (!t) return null;
    return inWorkspace(t.workspaceId, async () => {
      if (!auth().permissions['support.ticket.view']) return null;
      const v = await tx.ticket.findFirst({ where: { AND: [await ticketScope(tx, 'support.ticket.view'), { id }] }, select: { number: true, subject: true } });
      return v ? `Ticket #${v.number}: ${v.subject}`.slice(0, 120) : null;
    });
  }

  /** Business-line channels for my business lines and my team's channel. */
  private async ensureAutoChannels(tx: Tx) {
    const a = auth();
    const have = await tx.chatChannel.findMany({ where: { OR: [{ kind: 'workspace', workspaceId: { in: a.accessibleWorkspaceIds } }, ...(a.teamId ? [{ kind: 'team', teamId: a.teamId }] : [])] }, select: { workspaceId: true, teamId: true, kind: true } });
    const missing = a.accessibleWorkspaceIds.filter((w) => !have.some((h) => h.kind === 'workspace' && h.workspaceId === w));
    if (missing.length) {
      const ws = await tx.workspace.findMany({ where: { id: { in: missing }, isArchived: false }, select: { id: true, name: true } });
      for (const w of ws) await tx.$executeRaw`INSERT INTO "ChatChannel" ("id", "tenantId", "kind", "name", "workspaceId", "updatedAt") VALUES (gen_random_uuid()::text, ${tenantId()}, 'workspace', ${w.name}, ${w.id}, now()) ON CONFLICT DO NOTHING`;
    }
    if (a.teamId && !have.some((h) => h.kind === 'team')) {
      const team = await tx.team.findUnique({ where: { id: a.teamId }, select: { name: true } });
      if (team) await tx.$executeRaw`INSERT INTO "ChatChannel" ("id", "tenantId", "kind", "name", "teamId", "updatedAt") VALUES (gen_random_uuid()::text, ${tenantId()}, 'team', ${`Team ${team.name}`}, ${a.teamId}, now()) ON CONFLICT DO NOTHING`;
    }
  }

  // ── writing ──

  private async post(tx: Tx, ch: Channel, m: Partial<Prisma.ChatMessageUncheckedCreateInput> & { kind: string }) {
    const a = auth();
    const msg = await tx.chatMessage.create({ data: { tenantId: tenantId(), channelId: ch.id, userId: a.userId, ...m } as Prisma.ChatMessageUncheckedCreateInput });
    await tx.chatChannel.update({ where: { id: ch.id }, data: { lastMessageAt: msg.createdAt } });
    await this.mark(tx, ch.id, msg.createdAt); // writing in a chat follows it and reads it up to here
    const mentionIds = (m.mentionIds as string[] | undefined) ?? [];
    if (mentionIds.length) {
      // Mentioned people follow the chat; the notification carries no message text (they may not see a record chat).
      for (const userId of mentionIds) {
        await tx.chatMember.upsert({ where: { channelId_userId: { channelId: ch.id, userId } }, create: { tenantId: tenantId(), channelId: ch.id, userId, isMember: false, lastReadAt: new Date(msg.createdAt.getTime() - 1) }, update: {} });
      }
      await notify(tx, mentionIds, { type: 'mention', title: `${a.name} mentioned you in team chat`, link: `/app/chat?c=${ch.id}` });
    }
    if (ch.kind === 'dm') {
      const other = (await tx.chatMember.findMany({ where: { channelId: ch.id, userId: { not: a.userId } }, select: { userId: true } })).map((x) => x.userId);
      const recent = await tx.notification.count({ where: { userId: { in: other }, type: 'chat', readAt: null, link: `/app/chat?c=${ch.id}` } });
      if (!recent) await notify(tx, other, { type: 'chat', title: `New message from ${a.name}`, link: `/app/chat?c=${ch.id}` });
    }
    live.publish(tenantId(), { type: 'chat.message', channelId: ch.id });
    return msg;
  }

  private system(tx: Tx, ch: Channel, body: string) {
    return tx.chatMessage.create({ data: { tenantId: tenantId(), channelId: ch.id, userId: auth().userId, kind: 'system', body } });
  }

  private async mark(tx: Tx, channelId: string, at: Date) {
    const userId = auth().userId;
    await tx.chatMember.upsert({
      where: { channelId_userId: { channelId, userId } },
      create: { tenantId: tenantId(), channelId, userId, isMember: false, lastReadAt: at },
      update: { lastReadAt: at },
    });
  }

  private async ownMessage(tx: Tx, id: string) {
    const m = await tx.chatMessage.findUnique({ where: { id } });
    if (!m || m.removedAt) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message not found' });
    await this.channel(tx, m.channelId);
    if (m.userId !== auth().userId) throw new ForbiddenException({ code: 'NOT_YOURS', message: 'You can edit only your own messages' });
    return m;
  }

  // ── helpers ──

  private async activeUsers(tx: Tx, ids: string[]) {
    if (!ids.length) return [];
    return (await tx.user.findMany({ where: { id: { in: [...new Set(ids)] }, isActive: true }, select: { id: true } })).map((u) => u.id);
  }

  private async names(tx: Tx, ids: string[]) {
    return new Map((await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  }

  /** Channel rows for the screen: name (the other person for a DM), unread count, last message. */
  private async describe(tx: Tx, list: Channel[]) {
    const me = auth().userId;
    if (!list.length) return [];
    const ids = list.map((c) => c.id);
    const marks = await tx.chatMember.findMany({ where: { channelId: { in: ids }, userId: me } });
    const dmOthers = await tx.chatMember.findMany({ where: { channelId: { in: list.filter((c) => c.kind === 'dm').map((c) => c.id) }, userId: { not: me } } });
    const names = await this.names(tx, dmOthers.map((d) => d.userId));
    const out = [];
    for (const c of list) {
      const since = readSince(c, marks.find((m) => m.channelId === c.id)?.lastReadAt);
      const [unread, mentions, last] = await Promise.all([
        tx.chatMessage.count({ where: { channelId: c.id, createdAt: { gt: since }, userId: { not: me }, removedAt: null, kind: { not: 'system' } } }),
        tx.chatMessage.count({ where: { channelId: c.id, createdAt: { gt: since }, mentionIds: { has: me }, removedAt: null } }),
        tx.chatMessage.findFirst({ where: { channelId: c.id, removedAt: null }, orderBy: { createdAt: 'desc' }, select: { body: true, kind: true, userId: true, createdAt: true, fileName: true } }),
      ]);
      const other = c.kind === 'dm' ? dmOthers.find((d) => d.channelId === c.id) : null;
      out.push({
        id: c.id, kind: c.kind, name: c.kind === 'dm' ? names.get(other?.userId ?? '') ?? 'Direct message' : c.name, topic: c.topic,
        workspaceId: c.workspaceId, recordType: c.recordType, recordId: c.recordId, otherUserId: other?.userId ?? null,
        isArchived: c.isArchived, isOwner: c.createdById === me, unread, mentions, lastMessageAt: c.lastMessageAt,
        last: last ? { kind: last.kind, text: last.kind === 'file' ? `📎 ${last.fileName}` : (last.body ?? '').slice(0, 100), mine: last.userId === me, at: last.createdAt } : null,
      });
    }
    return out;
  }
}

/** Routes of ChatController (Express). */
export const ChatRoutes = controller({ prefix: 'api/v1/chat', create: (get) => new ChatController(get(DbService)) }, (r, c) => {
  r.get('channels', {}, () => c.channels());
  r.get('unread', {}, () => c.unread());
  r.get('people', {}, () => c.people());
  r.post('channels', {}, (req) => c.createGroup(req.body));
  r.patch('channels/:id', {}, (req) => c.editGroup(param(req, 'id'), req.body));
  r.get('channels/:id/members', {}, (req) => c.members(param(req, 'id')));
  r.post('dm', { status: 200 }, (req) => c.dm(req.body));
  r.post('record', { status: 200 }, (req) => c.record(req.body));
  r.get('channels/:id/messages', {}, (req) => c.messages(param(req, 'id'), query(req)));
  r.post('channels/:id/messages', {}, (req) => c.send(param(req, 'id'), req.body));
  r.put('channels/:id/files', {}, (req) => c.upload(param(req, 'id'), query(req, 'name'), query(req, 'caption'), req));
  r.get('messages/:id/file', { manual: true }, (req, res) => c.file(param(req, 'id'), res));
  r.post('channels/:id/meeting', { status: 200 }, (req) => c.meeting(param(req, 'id')));
  r.patch('messages/:id', {}, (req) => c.edit(param(req, 'id'), req.body));
  r.post('messages/:id/remove', { status: 200 }, (req) => c.remove(param(req, 'id')));
  r.post('channels/:id/read', { status: 200 }, (req) => c.read(param(req, 'id')));
});

/** Runs `fn` as if this business line were selected (null = organization view); null when the person has no access to it. */
async function inWorkspace<T>(workspaceId: string | null, fn: () => Promise<T | null>): Promise<T | null> {
  const c = ctx();
  const a = auth();
  if (workspaceId && !a.accessibleWorkspaceIds.includes(workspaceId)) return null;
  const permissions = resolvePermissions(a.assignments, { workspaceId, features: a.features });
  return contextStore.run({ ...c, auth: { ...a, workspaceId, permissions } }, fn);
}

/** Read up to here. Channels never opened count from when they were made (business-line and team channels: the last 7 days only). */
function readSince(c: { kind: string; createdAt: Date }, mark: Date | undefined) {
  if (mark) return mark;
  return c.kind === 'workspace' || c.kind === 'team' ? new Date(Math.max(c.createdAt.getTime(), Date.now() - 7 * 86_400_000)) : new Date(0);
}

/** Unread totals for the signed-in person (menu badge, Android app). Record chats count once the person follows them. */
export async function chatUnread(tx: Tx) {
  const a = auth();
  const mine = await tx.chatMember.findMany({ where: { userId: a.userId } });
  const memberOf = mine.filter((m) => m.isMember && !m.leftAt).map((m) => m.channelId);
  const channels = await tx.chatChannel.findMany({
    where: {
      isArchived: false,
      OR: [
        { kind: 'workspace', workspaceId: { in: a.accessibleWorkspaceIds } },
        ...(a.teamId ? [{ kind: 'team', teamId: a.teamId }] : []),
        { kind: { in: ['group', 'dm'] }, id: { in: memberOf } },
        { kind: 'record', id: { in: mine.map((m) => m.channelId) } },
      ],
    },
    select: { id: true, kind: true, createdAt: true },
  });
  let unread = 0, mentions = 0;
  const perChannel: { id: string; unread: number }[] = [];
  for (const c of channels) {
    const mark = readSince(c, mine.find((m) => m.channelId === c.id)?.lastReadAt);
    const n = await tx.chatMessage.count({ where: { channelId: c.id, createdAt: { gt: mark }, userId: { not: a.userId }, removedAt: null, kind: { not: 'system' } } });
    const m = await tx.chatMessage.count({ where: { channelId: c.id, createdAt: { gt: mark }, mentionIds: { has: a.userId }, removedAt: null } });
    unread += n; mentions += m;
    if (n) perChannel.push({ id: c.id, unread: n });
  }
  return { unread, mentions, channels: perChannel };
}

function readBody(req: Request, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) { reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Files up to 10 MB can be shared in chat' })); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
