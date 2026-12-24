import { Logger } from '../../common/logger';
import { validChatWebhook, type ChatProvider } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { isDevMode } from '../../common/env';
import { publicFetch } from '../../common/ssrf';
import { decrypt } from '../../auth/crypto';
import { licensed } from '../../common/auth-for';
import { contextStore } from '../../common/context';

const BACKOFF_MIN = [1, 5, 30, 120];
const MAX_ATTEMPTS = 5;
export const PAUSE_AFTER = 20;

/** CHAT_STANDIN_URL points channel posts at a local stand-in for tests (development only, ignored in production). */
export const chatStandin = () => (isDevMode() ? process.env.CHAT_STANDIN_URL?.replace(/\/$/, '') : undefined);

/**
 * Posts queued Slack / Teams alerts every few seconds (platform connection, across organizations). Each address is
 * checked again before sending; failures retry with back-off; 20 failures in a row pause the channel's alerts until
 * someone saves its address again.
 */
export class ChatDispatcher {
  private readonly log = new Logger('ChatAlerts');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastCleanup = 0;
  constructor(private db: DbService) {}

  onModuleInit() {
    if (process.env.WEBHOOKS_DISABLED === 'true') return;
    this.timer = setInterval(() => { this.run().catch((e) => this.log.error(e instanceof Error ? e.message : e)); }, 3_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async run(onlyTenantId?: string) {
    if (this.busy) return 0;
    this.busy = true;
    let sent = 0;
    try {
      const p = this.db.platform;
      const due = await p.chatDelivery.findMany({ where: { status: 'pending', nextAttemptAt: { lte: new Date() }, ...(onlyTenantId ? { tenantId: onlyTenantId } : {}) }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true } });
      for (const d of due) { await this.deliver(d.id); sent++; }
      if (Date.now() - this.lastCleanup > 3_600_000) {
        this.lastCleanup = Date.now();
        await p.chatDelivery.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
      }
    } finally { this.busy = false; }
    return sent;
  }

  async deliver(id: string) {
    const p = this.db.platform;
    const d = await p.chatDelivery.findUnique({ where: { id }, include: { app: true } });
    if (!d || d.status !== 'pending') return;
    const app = d.app;
    const fail = (error: string) => p.chatDelivery.update({ where: { id }, data: { status: 'failed', error } });
    if (!app.isActive || !app.webhookUrlEnc) return void (await fail('The channel is switched off or has no address'));
    const t = await p.tenant.findUnique({ where: { id: d.tenantId }, select: { id: true, slug: true, name: true, status: true } });
    if (!t || !(await contextStore.run({ traceId: `chat-${id}`, ip: null, tenant: t }, () => licensed(this.db, 'module.integrations')))) return void (await fail('Slack and Teams are not part of the licence'));
    if (app.failureCount >= PAUSE_AFTER) return void (await fail(`Paused after ${PAUSE_AFTER} failures in a row. Save the channel address again to restart.`));
    let url: string;
    try { url = decrypt(app.webhookUrlEnc); } catch { return void (await fail('The saved address cannot be read')); }
    const standin = chatStandin();
    if (!validChatWebhook(app.provider as ChatProvider, url, standin)) return void (await fail('The saved address is not a Slack or Teams webhook'));
    let status: number | null = null, error: string | null = null;
    try {
      const init: RequestInit = { method: 'POST', body: JSON.stringify(d.payload), redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'UBOS-Chat/1.0' } };
      const res = standin && url.startsWith(`${standin}/`) ? await fetch(url, init) : await publicFetch(url, init);
      status = res.status;
      if (status < 200 || status >= 300) error = `HTTP ${status}: ${(await res.text().catch(() => '')).slice(0, 200)}`;
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    const ok = !error;
    const attempts = d.attempts + 1;
    await p.chatDelivery.update({
      where: { id },
      data: ok ? { status: 'delivered', attempts, responseStatus: status, error: null, deliveredAt: new Date() }
        : { status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', attempts, responseStatus: status, error, nextAttemptAt: new Date(Date.now() + (BACKOFF_MIN[attempts - 1] ?? 120) * 60_000) },
    });
    await p.chatApp.update({ where: { id: app.id }, data: ok ? { failureCount: 0, lastStatus: status, lastError: null, lastSentAt: new Date() } : { failureCount: { increment: 1 }, lastStatus: status, lastError: error?.slice(0, 300) } });
  }
}
