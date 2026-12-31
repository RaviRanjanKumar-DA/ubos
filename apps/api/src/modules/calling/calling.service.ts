import { HttpException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import { normalizeMobile, LIVE_TENANT_STATUSES } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { contextStore } from '../../common/context';
import { tenantFeatures } from '../../common/auth-for';
import { live } from '../../common/live';
import { notify } from '../../common/notify';
import { stickyCaller } from '../../common/campaign-access';
import { storage } from '../../common/storage';
import { decrypt, encrypt } from '../../auth/crypto';
import { assertPublicUrl, publicFetch, type IntegrationConfig } from '../integration-runtime';
import { ingestCall, isLiveNotice, normalizeCloudCall } from './call-pipeline';
import { findCloudDial, forgetCloudDials } from './cloud-dials';

const MAX_RECORDING = 50 * 1024 * 1024;
// Webhooks of these connections carry calls (not enquiries) and go through the call pipeline. Every integration of the
// catalogue's Calling category is added at startup (registerCallProviders), so a newly listed provider needs no change here.
export const CALL_PROVIDERS = new Set(['callerdesk', 'exotel', 'knowlarity', 'twilio']);
export const registerCallProviders = (keys: string[]) => keys.forEach((k) => CALL_PROVIDERS.add(k));
export const recordingKey = (tenantId: string, callId: string) => `${tenantId}/recordings/${callId}.rec`;

/** Cloud calling: incoming call webhooks, recordings copied or linked, retention. Click-to-call is in dialers.ts. */
export class CallingService {
  private readonly log = new Logger('Calling');
  constructor(private db: DbService) {}

  /** One webhook record from a cloud-calling provider → the call pipeline. */
  async ingestCloud(tenantId: string, provider: string, cfg: IntegrationConfig, record: Record<string, unknown>) {
    if (isLiveNotice(record)) return { status: 'ignored' as const };
    const n = normalizeCloudCall(provider, record);
    // A call made with the Call button: the request says exactly who called whom, and for which lead.
    const dial = n.direction === 'outbound' ? await this.db.tenant((tx) => findCloudDial(tx, provider, n)) : null;
    if (dial) n.phone = dial.customer;
    if (!n.externalId || !n.phone) return { status: 'rejected' as const, error: 'The call id or the customer number is missing' };
    const settings = await this.db.tenant((tx) => tx.organizationSetting.findFirst());
    const agent = n.agent ? normalizeMobile(n.agent) : null;
    const user = dial ? { id: dial.userId } : agent ? await this.db.tenant((tx) => tx.user.findFirst({ where: { mobile: agent, isActive: true } })) : null;
    const r = await this.db.tenant((tx) => ingestCall(tx, {
      tenantId, userId: user?.id ?? null, channel: 'cloud', provider, unknownWorkspaceId: cfg.values.businessLine || settings?.unknownCallerWorkspaceId || null,
    }, { externalId: n.externalId!, direction: n.direction, phone: n.phone!, startedAt: n.startedAt, ringSec: n.ringSec, talkSec: n.talkSec, answered: n.answered, leadId: dial?.leadId ?? null }));
    r.live.forEach((e) => live.publish(tenantId, e));
    if (n.recordingUrl && r.status !== 'duplicate') await this.keepRecording(tenantId, r.callId, n.recordingUrl, settings?.recordingMode ?? 'ubos');
    if (n.transcript && r.callId) await this.db.tenant((tx) => tx.call.updateMany({ where: { id: r.callId!, transcript: null }, data: { transcript: n.transcript } }));
    if (r.status === 'created' && n.direction === 'inbound' && !n.answered) await this.missed(r.callId, r.leadId, n.isVoicemail);
    return { status: r.status, callId: r.callId, leadId: r.leadId };
  }

  /**
   * A missed call or a voicemail: marked on the call, and a call-back task for the customer's sticky caller or the lead's owner (one open call-back per
   * lead at a time), so nobody who rang is forgotten.
   */
  private async missed(callId: string, leadId: string | null, isVoicemail: boolean) {
    await this.db.tenant(async (tx) => {
      if (isVoicemail) await tx.call.update({ where: { id: callId }, data: { isVoicemail: true } });
      if (!leadId) return;
      const lead = await tx.lead.findUnique({ where: { id: leadId }, include: { customer: { select: { name: true } } } });
      // On a sticky campaign the customer's own caller rings back, else the lead's owner.
      const who = lead ? await stickyCaller(tx, lead.workspaceId, { id: lead.customerId }) ?? lead.ownerId : null;
      if (!lead || !who) return;
      const open = await tx.task.findFirst({ where: { leadId, type: 'call', doneAt: null, title: { startsWith: 'Call back' } }, select: { id: true } });
      if (open) return;
      const title = isVoicemail ? `Call back ${lead.customer.name} — left a voicemail` : `Call back ${lead.customer.name} — missed call`;
      await tx.task.create({ data: { tenantId: lead.tenantId, workspaceId: lead.workspaceId, leadId, type: 'call', title, dueAt: new Date(), assigneeId: who, createdById: who } });
      await notify(tx, [who], { type: 'call', title, link: `/app/leads/${leadId}` });
    });
  }

  /**
   * Voicemail drop: asks the provider (through the address in its settings) to play the recorded message to the number.
   * {to} {audio} {callerid} {key} are filled in.
   */
  async dropVoicemail(cfg: IntegrationConfig, to: string) {
    const v = cfg.values;
    if (!v.voicemailDropUrl || !v.voicemailAudio) throw new HttpException({ code: 'DROP_NOT_SET', message: 'Add the voicemail drop address and the recorded message link in the calling integration first' }, 400);
    const values: Record<string, string> = { to: to.replace(/^\+91/, ''), audio: v.voicemailAudio, callerid: v.callerId ?? '', key: v.apiKey ?? '' };
    const url = v.voicemailDropUrl.replace(/\{(to|audio|callerid|key)\}/g, (_, k: string) => encodeURIComponent(values[k]));
    await assertPublicUrl(url);
    const res = await publicFetch(url, { signal: AbortSignal.timeout(15_000) }).catch((e) => { throw new HttpException({ code: 'PROVIDER_UNREACHABLE', message: `The calling provider could not be reached: ${e instanceof Error ? e.message : e}` }, 502); });
    const text = await res.text();
    if (!res.ok || /"type"\s*:\s*"error"|"status"\s*:\s*"(error|fail)/i.test(text)) throw new HttpException({ code: 'PROVIDER_REFUSED', message: `The provider refused the voicemail: ${text.slice(0, 160)}` }, 502);
    return { ok: true };
  }

  /** "Copy into UBOS" downloads the provider's file (encrypted at rest); "link only" stores the address, encrypted. */
  private async keepRecording(tenantId: string, callId: string, url: string, mode: string) {
    if (mode === 'ubos') {
      try {
        await assertPublicUrl(url);
        const res = await publicFetch(url, { signal: AbortSignal.timeout(20_000) });
        const len = Number(res.headers.get('content-length') ?? 0);
        if (!res.ok || len > MAX_RECORDING) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_RECORDING || !buf.length) throw new Error('Empty or too large');
        const k = recordingKey(tenantId, callId);
        await storage.put(k, buf);
        const mime = (res.headers.get('content-type') ?? 'audio/mpeg').split(';')[0];
        await this.db.tenant((tx) => tx.call.update({ where: { id: callId }, data: { recordingStatus: 'ready', recordingKey: k, recordingBytes: buf.length, recordingMime: /^audio\//.test(mime) ? mime : 'audio/mpeg', recordingLinkEnc: encrypt(url) } }));
        return;
      } catch (e) {
        this.log.warn(`Recording copy failed, keeping the link: ${e instanceof Error ? e.message : e}`);
      }
    }
    await this.db.tenant((tx) => tx.call.update({ where: { id: callId }, data: { recordingStatus: 'link', recordingLinkEnc: encrypt(url) } }));
  }

  /** The recording bytes (decrypted) or the provider link for one call. */
  async recording(call: { id: string; tenantId: string; recordingStatus: string; recordingKey: string | null; recordingLinkEnc: string | null; recordingMime: string | null }) {
    if (call.recordingStatus === 'ready' && call.recordingKey) return { data: await storage.get(call.recordingKey), mime: call.recordingMime ?? 'audio/mpeg' };
    if (call.recordingStatus === 'link' && call.recordingLinkEnc) return { link: decrypt(call.recordingLinkEnc) };
    return null;
  }

  /** Deletes recordings older than the retention (organization setting, never longer than the plan). Runs from the scheduler. */
  async purge(onlyTenantId?: string) {
    const tenants = await this.db.platform.tenant.findMany({ where: { status: { in: LIVE_TENANT_STATUSES }, ...(onlyTenantId ? { id: onlyTenantId } : {}) } });
    let removed = 0;
    for (const t of tenants) {
      await contextStore.run({ traceId: `purge-${Date.now()}`, ip: null, tenant: { id: t.id, slug: t.slug, name: t.name, status: t.status } }, async () => {
        await this.db.tenant((tx) => forgetCloudDials(tx));
        const { plan } = await this.db.tenant((tx) => tenantFeatures(tx));
        const org = await this.db.tenant((tx) => tx.organizationSetting.findFirst());
        const days = Math.min(plan?.recordingRetentionDays ?? 90, org?.recordingRetentionDays ?? Number.MAX_SAFE_INTEGER);
        const before = new Date(Date.now() - days * 86_400_000);
        const old = await this.db.tenant((tx) => tx.call.findMany({ where: { startedAt: { lt: before }, recordingStatus: { in: ['ready', 'link', 'uploading'] } }, take: 500 }));
        for (const c of old) {
          if (c.recordingKey) await storage.remove(c.recordingKey);
          await storage.remove(`${recordingKey(t.id, c.id)}.part`).catch(() => undefined);
          await this.db.tenant((tx) => tx.call.update({ where: { id: c.id }, data: { recordingStatus: 'deleted', recordingKey: null, recordingLinkEnc: null } }));
          removed++;
        }
      });
    }
    return removed;
  }
}
