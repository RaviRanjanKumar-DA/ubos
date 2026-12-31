import { Prisma } from '@ubos/database';
import { BULK_LIMITS, bulkHours, inHours, LIVE_TENANT_STATUSES, nextRepeat, waProblem, type BulkLeft } from '@ubos/shared';
import { HttpException } from '../../http/exceptions';
import { assertPersonReady, authFor, licensed } from '../../common/auth-for';
import { contextStore, ctx, type TenantInfo } from '../../common/context';
import { DbService } from '../../common/db.service';
import { isDevMode } from '../../common/env';
import { Logger } from '../../common/logger';
import { live } from '../../common/live';
import { notify } from '../../common/notify';
import { inWorkspace } from '../../common/per-workspace';
import { MessagingService } from '../messaging/messaging.service';
import { graphSend, WaRefused } from '../whatsapp/graph';
import { addressOf, toWaId, WhatsAppService, type MessageTemplate } from '../whatsapp/whatsapp.service';
import { asSent, bulkPerm, resolveAudience } from './audience';

type Bulk = Prisma.BulkMessageGetPayload<object>;
type One = Prisma.BulkMessageRecipientGetPayload<object>;
const TICK = () => Number(process.env.BULK_TICK_MS ?? 5000);
const AT_ONCE = 8;
export const PAGE = '/app/bulk-messages';
/** The hours rule can be switched off for tests on a development machine only. */
const hoursOf = (b: Pick<Bulk, 'purpose' | 'dayOnly'>) => (isDevMode() && process.env.BULK_ANY_HOUR === 'true' ? null : bulkHours(b.purpose, b.dayOnly));

/**
 * Sends bulk messages (8.40) in the background for every organization: plans that are due, repeats, and the queue of
 * people. A person is claimed before sending and never tried again when it is not clear whether the message went out,
 * so nobody gets it twice. The whole message stops when WhatsApp says the number or template is in trouble.
 */
export class BulkSender {
  private readonly log = new Logger('BulkMessages');
  private timer: NodeJS.Timeout | null = null;
  private readonly running = new Set<string>();
  /** Failures one after the other, per message. */
  private readonly bad = new Map<string, number>();
  constructor(private db: DbService, private wa: WhatsAppService, private messaging: MessagingService) {
    wa.onBulkTrouble = (id, why) => this.pause(id, why);
  }

  onModuleInit() {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => { this.runAll().catch((e) => this.log.error(e instanceof Error ? e.message : e)); }, TICK());
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async runAll() {
    // Only organizations that have something to do now. Each runs on its own, so a slow one holds up nobody.
    const due = await this.db.platform.bulkMessage.findMany({ where: { OR: [{ status: 'sending' }, { status: { in: ['scheduled', 'repeating'] }, sendAt: { lte: new Date() } }] }, distinct: ['tenantId'], select: { tenantId: true } });
    if (!due.length) return;
    const tenants = await this.db.platform.tenant.findMany({ where: { id: { in: due.map((d) => d.tenantId) }, status: { in: LIVE_TENANT_STATUSES } } });
    for (const t of tenants) void this.runTenant({ id: t.id, slug: t.slug, name: t.name, status: t.status });
  }

  /** One round for one organization, one at a time. */
  async runTenant(t: TenantInfo) {
    if (this.running.has(t.id)) return;
    this.running.add(t.id);
    try {
      await contextStore.run({ traceId: `bulk-${Date.now()}`, ip: null, tenant: t }, async () => {
        if (!(await licensed(this.db, 'svc.bulk_messages'))) return;
        await this.repeats();
        const rows = await this.db.tenant((tx) => tx.bulkMessage.findMany({ where: { OR: [{ status: 'sending' }, { status: 'scheduled', sendAt: { lte: new Date() } }] }, orderBy: { sendAt: 'asc' }, take: 20 }));
        for (const b of rows) {
          if (!inHours(new Date(), hoursOf(b))) continue; // goes on when the hours open
          try { await this.advance(b); } catch (e) { this.log.error(`${b.id}: ${e instanceof Error ? e.message : e}`); await this.pause(b.id, e instanceof HttpException ? messageOf(e) : 'It stopped because of a problem in UBOS. Press Continue to try again'); }
        }
      });
    } catch (e) { this.log.error(e instanceof Error ? e.message : e); } finally { this.running.delete(t.id); }
  }

  /** A repeating message makes one message of its own each time, so every round has its own report. */
  private async repeats() {
    const now = new Date();
    for (const b of await this.db.tenant((tx) => tx.bulkMessage.findMany({ where: { status: 'repeating', sendAt: { lte: now } }, take: 50 }))) {
      await this.db.tenant(async (tx) => {
        const next = nextRepeat(b.startedAt ?? b.sendAt!, b.repeat, now);
        const over = !next || (b.repeatUntil && next > b.repeatUntil);
        const mine = await tx.bulkMessage.updateMany({ where: { id: b.id, status: 'repeating', sendAt: b.sendAt }, data: over ? { status: 'sent', finishedAt: now, sendAt: null } : { sendAt: next } });
        if (!mine.count) return;
        // After a long stop only the latest round goes out, and not when it is more than a day late.
        if (now.getTime() - b.sendAt!.getTime() > 86_400_000) return;
        const round = await tx.bulkMessage.create({ data: {
          tenantId: b.tenantId, workspaceId: b.workspaceId, name: b.name, purpose: b.purpose, channel: b.channel, templateId: b.templateId, fill: b.fill, subject: b.subject, body: b.body, audience: b.audience as Prisma.InputJsonValue,
          skipDays: b.skipDays, perMinute: b.perMinute, dayOnly: b.dayOnly, status: 'scheduled', sendAt: now, parentId: b.id, createdById: b.createdById, startedById: b.startedById,
        } });
        // A pasted list belongs to the first message: every round gets a copy.
        if ((b.audience as { kind?: string }).kind === 'numbers') await tx.$executeRaw`INSERT INTO "BulkMessageRecipient" ("id","tenantId","bulkId","name","address","data","status") SELECT gen_random_uuid()::text, "tenantId", ${round.id}, "name", "address", "data", 'listed' FROM "BulkMessageRecipient" WHERE "bulkId" = ${b.id} AND "status" = 'listed'`;
      });
    }
  }

  private async advance(b: Bulk) {
    if (b.status === 'scheduled') {
      const mine = await this.db.tenant((tx) => tx.bulkMessage.updateMany({ where: { id: b.id, status: 'scheduled' }, data: { status: 'sending' } }));
      if (!mine.count) return;
      this.bad.delete(b.id);
    }
    if (!b.startedAt && !(await this.gather(b))) return;
    await this.sendSome(b);
  }

  /** Looks up who gets it, with the present permissions of the person who started it. */
  private async gather(b: Bulk) {
    const t = ctx().tenant!;
    const who = b.startedById ?? b.createdById;
    const person = await this.db.tenant((tx) => tx.user.findFirst({ where: { id: who, isActive: true }, select: { id: true } }));
    const a = person ? await authFor(this.db, t, who) : null;
    if (!a) { await this.pause(b.id, 'The person who planned it no longer works here. Copy the message and start it again'); return false; }
    await assertPersonReady(this.db, a);
    const list = await contextStore.run({ ...ctx(), auth: a }, () => inWorkspace(a, b.workspaceId, bulkPerm(b.channel), () => this.db.tenant((tx) => resolveAudience(tx, b), { timeoutMs: 60_000 })));
    if (!list) { await this.pause(b.id, `${a.name} may no longer send bulk messages in this business line. Somebody who may can copy it and start it`); return false; }
    const now = new Date();
    for (let i = 0; i < list.people.length; i += 1000) {
      const part = list.people.slice(i, i + 1000);
      await this.db.tenant(async (tx) => {
        await tx.bulkMessageRecipient.deleteMany({ where: { bulkId: b.id, status: 'listed', address: { in: part.map((p) => p.address) } } });
        await tx.bulkMessageRecipient.createMany({ data: part.map((p) => ({ tenantId: b.tenantId, bulkId: b.id, leadId: p.leadId, customerId: p.customerId, name: p.name, address: p.address, data: p.data as unknown as Prisma.InputJsonValue, nextAt: now })), skipDuplicates: true });
      }, { timeoutMs: 30_000 });
    }
    await this.db.tenant(async (tx) => {
      await tx.bulkMessageRecipient.deleteMany({ where: { bulkId: b.id, status: 'listed' } });
      await tx.bulkMessage.update({ where: { id: b.id }, data: { startedAt: now, left: list.left as Prisma.InputJsonValue } });
    });
    return true;
  }

  private async sendSome(b: Bulk) {
    const stuck = new Date(Date.now() - BULK_LIMITS.stuckMinutes * 60_000);
    const take = Math.max(1, Math.round((b.perMinute * TICK()) / 60_000));
    const batch = await this.db.tenant(async (tx) => {
      await tx.bulkMessageRecipient.updateMany({ where: { bulkId: b.id, status: 'sending', claimedAt: { lt: stuck } }, data: { status: 'failed', error: 'It is not clear whether it went out, so it was not sent again' } });
      const rows = await tx.bulkMessageRecipient.findMany({ where: { bulkId: b.id, status: 'queued', nextAt: { lte: new Date() } }, orderBy: { nextAt: 'asc' }, take });
      const mine: One[] = [];
      if (rows.length) {
        const got = await tx.$queryRaw<{ id: string }[]>`UPDATE "BulkMessageRecipient" SET "status" = 'sending', "claimedAt" = now() AT TIME ZONE 'UTC', "tries" = "tries" + 1 WHERE "id" IN (${Prisma.join(rows.map((r) => r.id))}) AND "status" = 'queued' RETURNING "id"`;
        const ids = new Set(got.map((g) => g.id));
        mine.push(...rows.filter((r) => ids.has(r.id)));
      }
      return mine;
    });
    if (batch.length) {
      const how = await this.prepare(b, batch);
      let stop: string | null = null;
      for (let i = 0; i < batch.length; i += AT_ONCE) {
        if (stop) { await this.release(batch.slice(i)); break; }
        const answers = await Promise.all(batch.slice(i, i + AT_ONCE).map((r) => this.sendOne(b, r, how)));
        stop = answers.find((x) => x) ?? null;
        // Somebody pressed Pause or Cancel: no more go out from this round.
        if (!stop && i + AT_ONCE < batch.length && !(await this.db.tenant((tx) => tx.bulkMessage.count({ where: { id: b.id, status: 'sending' } })))) { await this.release(batch.slice(i + AT_ONCE)); break; }
      }
      if (stop) return this.pause(b.id, stop);
    }
    // Cancelled while this round was out: whoever was put back in the queue will not be sent to either.
    await this.db.tenant(async (tx) => { if (await tx.bulkMessage.count({ where: { id: b.id, status: 'cancelled' } })) await tx.bulkMessageRecipient.updateMany({ where: { bulkId: b.id, status: 'queued' }, data: { status: 'skipped', error: 'Cancelled before sending' } }); });
    const waiting = await this.db.tenant((tx) => tx.bulkMessageRecipient.count({ where: { bulkId: b.id, status: { in: ['queued', 'sending'] } } }));
    if (!waiting) await this.finish(b.id);
  }

  private release(rows: One[]) {
    return this.db.tenant((tx) => tx.bulkMessageRecipient.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'sending' }, data: { status: 'queued', claimedAt: null, tries: { decrement: 1 } } }));
  }

  /** Read once for the round: templates, connection and who said stop since the list was made. */
  private async prepare(b: Bulk, batch: One[]) {
    return this.db.tenant(async (tx) => {
      const ids = [b.templateId, ...batch.map((r) => (r.data as { t?: string }).t)].filter(Boolean) as string[];
      const templates = new Map((await tx.messageTemplate.findMany({ where: { id: { in: ids } } })).map((t) => [t.id, t]));
      const key = (x: string) => (b.channel === 'whatsapp' ? toWaId(x) : x);
      const marketing = b.purpose === 'marketing' || templates.get(b.templateId ?? '')?.category === 'marketing';
      const stopped = new Set((await tx.messageOptOut.findMany({ where: { channel: { in: marketing ? [b.channel, `${b.channel}_marketing`] : [b.channel] }, address: { in: batch.map((r) => key(r.address)) } } })).map((o) => o.address));
      for (const c of await tx.customer.findMany({ where: { id: { in: batch.map((r) => r.customerId).filter(Boolean) as string[] } }, select: { id: true, erasedAt: true, whatsappOptOut: true, smsOptOut: true, emailOptOut: true } })) if (c.erasedAt || (b.channel === 'whatsapp' ? c.whatsappOptOut : b.channel === 'sms' ? c.smsOptOut : c.emailOptOut)) stopped.add(c.id);
      return { cfg: b.channel === 'whatsapp' ? await this.wa.config(tx) : null, templates, stopped, key };
    });
  }

  /** Sends to one person. Returns why the whole message must stop, or null. */
  private async sendOne(b: Bulk, r: One, how: Awaited<ReturnType<BulkSender['prepare']>>): Promise<string | null> {
    const set = (data: Prisma.BulkMessageRecipientUncheckedUpdateInput) => this.db.tenant((tx) => tx.bulkMessageRecipient.update({ where: { id: r.id }, data }));
    if (how.stopped.has(how.key(r.address)) || (r.customerId && how.stopped.has(r.customerId))) { await set({ status: 'skipped', error: 'Asked not to get messages' }); return null; }
    const d = r.data as { v?: Record<string, string>; t?: string };
    const template = b.templateId ? how.templates.get(d.t ?? b.templateId) ?? null : null;
    try {
      const done = await this.deliver(b, r, template, d.v ?? {}, how.cfg);
      this.bad.delete(b.id);
      await this.db.tenant(async (tx) => {
        // WhatsApp's "failed" can be here before we are.
        const m = await tx.message.findUnique({ where: { id: done.messageId }, select: { status: true, error: true, errorCode: true } });
        await tx.bulkMessageRecipient.update({ where: { id: r.id }, data: { ...done, sentAt: new Date(), ...(m?.status === 'failed' ? { status: 'failed', error: m.error, errorCode: m.errorCode } : { status: 'sent', error: null, errorCode: null }) } });
      });
      return null;
    } catch (e) {
      const text = messageOf(e).slice(0, 300);
      if (e instanceof WaRefused) {
        if (e.unclear) { await set({ status: 'failed', error: 'WhatsApp did not answer clearly, so it was not sent again' }); return this.count(b.id, text); }
        const p = e.metaCode === null && (e.getResponse() as { code?: string }).code === 'WHATSAPP_UNREACHABLE' ? { kind: 'later' as const, minutes: 2, text } : waProblem(e.metaCode, r.tries, text);
        if (p.kind === 'later' && r.tries + 1 < BULK_LIMITS.tries) { await set({ status: 'queued', claimedAt: null, nextAt: new Date(Date.now() + p.minutes * 60_000), error: p.text, errorCode: e.metaCode }); return e.metaCode === null ? this.count(b.id, p.text) : null; }
        if (p.kind === 'stop') { await set({ status: 'queued', claimedAt: null, error: p.text, errorCode: e.metaCode }); return p.text; }
        await set({ status: p.kind === 'opted_out' ? 'skipped' : 'failed', error: p.text, errorCode: e.metaCode });
        if (p.kind === 'opted_out') await this.db.tenant((tx) => this.wa.setOptOut(tx, b.tenantId, 'whatsapp_marketing', toWaId(r.address), true, 'whatsapp_settings'));
        // Numbers that are not on WhatsApp are the list's fault, not a reason to stop.
        return e.metaCode === null ? this.count(b.id, p.text) : null;
      }
      // Not connected, template removed or not approved: the same for everybody.
      if (e instanceof HttpException && e.getStatus() === 400) { await set({ status: 'queued', claimedAt: null, error: text }); return text; }
      await set({ status: 'failed', error: text });
      return this.count(b.id, text);
    }
  }

  private count(id: string, why: string) {
    const n = (this.bad.get(id) ?? 0) + 1;
    this.bad.set(id, n);
    return n >= BULK_LIMITS.stopAfterFailures ? `${n} messages in a row did not go out: ${why}` : null;
  }

  private async deliver(b: Bulk, r: One, t: MessageTemplate | null, v: Record<string, string>, cfg: Awaited<ReturnType<WhatsAppService['config']>>) {
    const userId = b.startedById ?? b.createdById;
    if (b.channel === 'whatsapp') {
      if (!cfg) throw new HttpException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)' }, 400);
      if (!t || t.isArchived) throw new HttpException({ code: 'TEMPLATE_NOT_FOUND', message: 'The template was removed' }, 400);
      const conv = await this.db.tenant(async (tx) => {
        const waId = toWaId(r.address);
        const lead = r.leadId ? await tx.lead.findUnique({ where: { id: r.leadId }, select: { ownerId: true, workspaceId: true } }) : null;
        const old = await tx.conversation.findUnique({ where: { tenantId_channel_waId: { tenantId: b.tenantId, channel: 'whatsapp', waId } } });
        if (old) return old.leadId || !r.leadId ? old : tx.conversation.update({ where: { id: old.id }, data: { leadId: r.leadId, customerId: r.customerId, workspaceId: lead?.workspaceId ?? b.workspaceId } });
        return tx.conversation.create({ data: { tenantId: b.tenantId, waId, leadId: r.leadId, customerId: r.customerId, workspaceId: lead?.workspaceId ?? b.workspaceId, assigneeId: lead?.ownerId ?? null, contactName: r.name, quiet: true } });
      });
      const m = await this.wa.sendPrepared(cfg, conv, asSent(t, b.fill), v, { userId, broadcastId: b.id, bulk: true });
      return { messageId: m.id, conversationId: conv.id };
    }
    const m = await this.messaging.sendBulk(ctx().tenant!, { bulk: b, person: r, template: t ? asSent(t, b.fill) : null, values: v, userId });
    return { messageId: m.id, conversationId: m.conversationId };
  }

  /** A trial to one's own number or address: nothing is counted. */
  async trial(b: Bulk, to: string, values: Record<string, string>) {
    const t = b.templateId ? await this.db.tenant((tx) => tx.messageTemplate.findFirst({ where: { id: b.templateId!, isArchived: false } })) : null;
    if (b.channel !== 'whatsapp') return this.messaging.trial(ctx().tenant!, { bulk: b, template: t ? asSent(t, b.fill) : null, values, to });
    const cfg = await this.db.tenant((tx) => this.wa.config(tx));
    if (!cfg || !t) throw new HttpException({ code: 'WHATSAPP_OFF', message: 'WhatsApp is not connected, or no template is chosen' }, 400);
    await graphSend(cfg, { ...addressOf({ waId: toWaId(to), waUserId: null }), ...(await this.wa.templatePayload(cfg, asSent(t, b.fill), (f) => (f.startsWith('text:') ? f.slice(5) : values[f] ?? ''))) });
  }

  /** Stops a message and tells the person who planned it. */
  async pause(id: string, why: string) {
    const b = await this.db.tenant(async (tx) => {
      const n = await tx.bulkMessage.updateMany({ where: { id, status: { in: ['sending', 'scheduled'] } }, data: { status: 'paused', note: why.slice(0, 500) } });
      if (!n.count) return null;
      const row = await tx.bulkMessage.findUniqueOrThrow({ where: { id } });
      await notify(tx, [row.createdById], { type: 'reminder', title: `Bulk message stopped: ${row.name}`, body: why.slice(0, 300), link: `${PAGE}?id=${id}` });
      return row;
    });
    if (b) { this.bad.delete(id); live.publish(b.tenantId, { type: 'message.updated' }); }
  }

  private async finish(id: string) {
    const done = await this.db.tenant(async (tx) => {
      const n = await tx.bulkMessage.updateMany({ where: { id, status: 'sending' }, data: { status: 'sent', finishedAt: new Date(), note: null } });
      if (!n.count) return null;
      const b = await tx.bulkMessage.findUniqueOrThrow({ where: { id } });
      const by = Object.fromEntries((await tx.bulkMessageRecipient.groupBy({ by: ['status'], where: { bulkId: id }, _count: true })).map((g) => [g.status, g._count]));
      const left = Object.values(b.left as Partial<Record<BulkLeft, number>>).reduce((x, y) => x! + y!, 0) ?? 0;
      await notify(tx, [b.createdById], { type: 'reminder', title: `Bulk message sent: ${b.name}`, body: `${by.sent ?? 0} sent, ${by.failed ?? 0} failed, ${(by.skipped ?? 0) + left} left out`, link: `${PAGE}?id=${id}` });
      return b;
    });
    if (done) { this.bad.delete(id); live.publish(done.tenantId, { type: 'message.updated' }); }
  }
}

function messageOf(e: unknown) {
  if (e instanceof HttpException) { const r = e.getResponse() as { message?: unknown } | string; return typeof r === 'string' ? r : String(r.message ?? e.message); }
  return e instanceof Error ? e.message : 'Failed';
}
