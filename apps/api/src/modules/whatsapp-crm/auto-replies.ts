import { isOpenNow, LIVE_TENANT_STATUSES } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { licensed } from '../../common/auth-for';
import { contextStore, ctx } from '../../common/context';
import { DbService } from '../../common/db.service';
import { Logger } from '../../common/logger';
import { notify } from '../../common/notify';
import { fillTyped } from '../bulk-messages/audience';
import { WhatsAppService, type WhoToTell } from '../whatsapp/whatsapp.service';

const AWAY_AGAIN = 12 * 3_600_000, PERSON_HERE = 30 * 60_000;

const holidays = async (tx: Tx) => new Set((await tx.holiday.findMany({ where: { isArchived: false }, select: { day: true } })).map((h) => h.day));

/**
 * What the WhatsApp number does by itself (8.43): welcome and away replies, sharing new chats among the team, a
 * reminder about chats nobody answered, closing old chats, and copying files that could not be copied at once.
 */
export class WhatsAppAutoReplies {
  private readonly log = new Logger('WhatsAppAuto');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  constructor(private db: DbService, private wa: WhatsAppService) { wa.afterMessage = (conv, m) => this.after(conv, m); }

  onModuleInit() {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => { this.tick().catch((e) => this.log.error(e instanceof Error ? e.message : e)); }, Number(process.env.WHATSAPP_TICK_MS ?? 60_000));
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async after(conv: WhoToTell, m: { first: boolean; answered: boolean; stopped: boolean }) {
    const s = await this.db.tenant((tx) => tx.whatsAppSetting.findFirst());
    if (!s || !(await licensed(this.db, 'svc.whatsapp_crm'))) return;
    if (s.shareChats && !conv.assigneeId) await this.db.tenant((tx) => this.share(tx, conv, s.shareWith));
    if (m.stopped || m.answered) return;
    const open = isOpenNow(s.hours, new Date(), await this.db.tenant((tx) => holidays(tx)));
    const away = s.awayOn && !open && s.awayText;
    const text = away ? s.awayText : m.first && s.welcomeOn ? s.welcomeText : '';
    if (!text) return;
    if (away) {
      if (conv.autoReplyAt && Date.now() - conv.autoReplyAt.getTime() < AWAY_AGAIN) return;
      if (await this.db.tenant((tx) => tx.message.count({ where: { conversationId: conv.id, direction: 'out', userId: { not: null }, broadcastId: null, createdAt: { gte: new Date(Date.now() - PERSON_HERE) } } }))) return;
    }
    // Claimed first: two messages at once get one answer.
    const claimed = await this.db.tenant(async (tx) => {
      const n = await tx.conversation.updateMany({ where: { id: conv.id, autoReplyAt: conv.autoReplyAt }, data: { autoReplyAt: new Date() } });
      if (!n.count) return null;
      const c = conv.customerId ? await tx.customer.findUnique({ where: { id: conv.customerId }, select: { name: true, whatsappOptOut: true } }) : null;
      return { name: c?.name ?? '' };
    });
    if (!claimed) return;
    const words = fillTyped(text, { name: claimed.name || 'there', business: ctx().tenant?.name ?? '' }).slice(0, 4096);
    await this.wa.sendText(conv.tenantId, conv.id, null, words, { auto: true });
  }

  /** The person with the fewest chats of the last day gets the next one. */
  private async share(tx: Tx, conv: WhoToTell, people: string[]) {
    const team = await tx.user.findMany({ where: { id: { in: people }, isActive: true }, select: { id: true }, orderBy: { name: 'asc' } });
    if (!team.length) return;
    const now = new Date();
    const away = new Set((await tx.userCover.findMany({ where: { userId: { in: team.map((t) => t.id) }, cancelledAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { userId: true } })).map((r) => r.userId));
    const here = team.filter((t) => !away.has(t.id));
    const load = new Map((await tx.conversation.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: team.map((t) => t.id) }, lastInboundAt: { gte: new Date(Date.now() - 86_400_000) } }, _count: true })).map((g) => [g.assigneeId, g._count]));
    const next = (here.length ? here : team).sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0))[0];
    const n = await tx.conversation.updateMany({ where: { id: conv.id, assigneeId: null }, data: { assigneeId: next.id } });
    if (n.count) await notify(tx, [next.id], { type: 'assignment', title: 'A WhatsApp chat was given to you', link: `/app/inbox?c=${conv.id}` });
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const [files, settings] = await Promise.all([
        this.db.platform.message.findMany({ where: { mediaState: 'waiting', updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } }, select: { id: true, tenantId: true }, take: 200 }),
        this.db.platform.whatsAppSetting.findMany({ where: { OR: [{ remindMinutes: { gt: 0 } }, { closeAfterDays: { gt: 0 } }] } }),
      ]);
      const ids = [...new Set([...files, ...settings].map((x) => x.tenantId))];
      if (!ids.length) return;
      for (const t of await this.db.platform.tenant.findMany({ where: { id: { in: ids }, status: { in: LIVE_TENANT_STATUSES } } })) {
        await contextStore.run({ traceId: `whatsapp-${Date.now()}`, ip: null, tenant: { id: t.id, slug: t.slug, name: t.name, status: t.status } }, async () => {
          const s = settings.find((x) => x.tenantId === t.id);
          if (s && (await licensed(this.db, 'svc.whatsapp_crm'))) await this.look(s);
          const mine = files.filter((f) => f.tenantId === t.id);
          if (mine.length && (await licensed(this.db, 'module.whatsapp'))) {
            const cfg = await this.db.tenant((tx) => this.wa.config(tx));
            if (cfg) for (const f of mine) await this.wa.fetchFile(cfg, f.id);
          }
        }).catch((e) => this.log.error(`${t.slug}: ${e instanceof Error ? e.message : e}`));
      }
    } finally { this.busy = false; }
  }

  private look(s: { remindMinutes: number; closeAfterDays: number; hours: unknown; shareWith: string[] }) {
    return this.db.tenant(async (tx) => {
      if (s.remindMinutes > 0 && isOpenNow(s.hours, new Date(), await holidays(tx))) {
        const late = await tx.conversation.findMany({ where: { channel: 'whatsapp', status: 'open', waitReminded: false, waitingSince: { lt: new Date(Date.now() - s.remindMinutes * 60_000) } }, take: 200, select: { id: true, assigneeId: true, contactName: true } });
        for (const c of late) {
          await tx.conversation.update({ where: { id: c.id }, data: { waitReminded: true } });
          await notify(tx, c.assigneeId ? [c.assigneeId] : s.shareWith, { type: 'reminder', title: `${c.contactName ?? 'A customer'} is waiting for an answer on WhatsApp`, link: `/app/inbox?c=${c.id}` });
        }
      }
      if (s.closeAfterDays > 0) await tx.conversation.updateMany({ where: { channel: 'whatsapp', status: 'open', waitingSince: null, lastMessageAt: { lt: new Date(Date.now() - s.closeAfterDays * 86_400_000) } }, data: { status: 'closed', unread: 0 } });
    });
  }
}
