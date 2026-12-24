import { randomUUID } from 'crypto';
import { LIVE_TENANT_STATUSES, MAX_VIDEO_BYTES, recordingParts, retryAt } from '@ubos/shared';
import { Logger } from '../../common/logger';
import { needVideoSpace } from '../../common/video-space';
import { tenantFeatures } from '../../common/auth-for';
import { contextStore } from '../../common/context';
import { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { publicFetch } from '../../common/ssrf';
import { storage } from '../../common/storage';
import type { IntegrationConfig } from '../integration-runtime';
import { addAsLesson, readSource, sealSource, videoKey, zoomConfig, type RecordingRow, type Source } from './recording-core';
import { meetingFiles, zoomFileUrl, ZoomError } from './zoom';

const PIECE = 4 * 1024 * 1024;
/** No news for this long means the copy was cut off (a restart, for example): it is taken up again. */
const STALE_MS = 5 * 60_000;
/** Room that must stay free on the disk after a copy. */
const SPARE_BYTES = 1024 * 1024 * 1024;
const KEEP_UNMATCHED_DAYS = 30;

/** An error that another try cannot mend. */
class Final extends Error {}

/**
 * Copies class recordings from Zoom into the encrypted video store, one at a time, in pieces, so memory stays small and
 * a cut-off copy goes on where it stopped. Runs as the system across organizations.
 */
export class RecordingCopier {
  private readonly log = new Logger('Recordings');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastCleanup = 0;
  constructor(private db: DbService) {}

  onModuleInit() {
    if (process.env.RECORDINGS_DISABLED === 'true') return;
    this.timer = setInterval(() => { this.run().catch((e) => this.log.error(e instanceof Error ? e.message : e)); }, Number(process.env.RECORDING_TICK_MS ?? 15_000));
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      const p = this.db.platform;
      for (let n = 0; n < 20; n++) {
        const stale = new Date(Date.now() - STALE_MS);
        const due = await p.classRecording.findFirst({ where: { OR: [{ status: 'waiting', nextAttemptAt: { lte: new Date() } }, { status: 'copying', heartbeatAt: { lt: stale } }] }, orderBy: { nextAttemptAt: 'asc' } });
        if (!due) break;
        const got = await p.classRecording.updateMany({ where: { id: due.id, OR: [{ status: 'waiting' }, { status: 'copying', heartbeatAt: { lt: stale } }] }, data: { status: 'copying', heartbeatAt: new Date(), attempts: { increment: 1 }, error: null, videoId: due.videoId ?? randomUUID() } });
        if (!got.count) continue;
        const t = await p.tenant.findUnique({ where: { id: due.tenantId } });
        if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) { await p.classRecording.update({ where: { id: due.id }, data: { status: 'waiting', nextAttemptAt: new Date(Date.now() + 86_400_000) } }); continue; }
        await contextStore.run({ traceId: `recording-${due.id}`, ip: null, tenant: { id: t.id, slug: t.slug, name: t.name, status: t.status } }, () => this.copy(due.id));
      }
      if (Date.now() - this.lastCleanup > 3_600_000) {
        this.lastCleanup = Date.now();
        // Meetings that belong to no course are nobody's class: their names are not kept.
        await p.classRecording.deleteMany({ where: { status: 'unmatched', createdAt: { lt: new Date(Date.now() - KEEP_UNMATCHED_DAYS * 86_400_000) } } });
      }
    } finally { this.busy = false; }
  }

  private async copy(id: string) {
    const { row, cfg, on } = await this.db.tenant(async (tx) => ({ row: await tx.classRecording.findUniqueOrThrow({ where: { id } }), cfg: await zoomConfig(tx), on: (await tenantFeatures(tx)).features.has('svc.class_videos') }));
    const key = videoKey(row.tenantId, row.videoId!);
    try {
      if (!on) throw new Final('Events and class videos are not in this licence');
      if (!cfg) throw new Final('Zoom is switched off in Integrations');
      await this.download(row, cfg, key);
      await this.finish(row, key);
    } catch (e) {
      const text = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      const full = /ENOSPC|EDQUOT/.test(text);
      await this.failed(row, full ? 'The server has no space left for this video' : text, e instanceof Final);
      if (e instanceof Final) await storage.dropPart(key);
    }
  }

  /** The address and a token that works now; asks Zoom again once the first token is too old. */
  private async source(row: RecordingRow, cfg: IntegrationConfig, fresh: boolean): Promise<Source> {
    const have = readSource(row.sourceEnc);
    if (!fresh && have?.token && have.until > Date.now() + 60_000) return have;
    const m = await meetingFiles(cfg, row.meetingUuid).catch((e) => { throw e instanceof ZoomError && e.status === 404 ? new Final('This recording is no longer on Zoom') : e; });
    const part = recordingParts(row.meetingUuid, m.files).find((x) => x.externalId === row.externalId);
    if (!part) throw new Final('This recording is no longer on Zoom');
    const s: Source = { url: part.url, token: m.token, until: Date.now() + 50 * 60_000 };
    await this.db.tenant((tx) => tx.classRecording.update({ where: { id: row.id }, data: { sourceEnc: sealSource(s), fileBytes: part.bytes } }));
    return s;
  }

  private async download(row: RecordingRow, cfg: IntegrationConfig, key: string) {
    // Everything arrived before, and only the last step was cut off.
    if (await storage.chunkedSize(key).catch(() => 0)) return;
    const tooBig = () => new Final('The recording is larger than 2 GB. Download it from Zoom, make it smaller and add it by hand.');
    if (Number(row.fileBytes) > MAX_VIDEO_BYTES) throw tooBig();
    await needVideoSpace(this.db.platform, row.tenantId, Number(row.fileBytes), row.videoId ?? undefined).catch((e) => { throw new Final(e instanceof Error ? e.message : String(e)); });
    const free = await storage.freeBytes();
    if (free !== null && free < Number(row.fileBytes) * 2 + SPARE_BYTES) throw new Error('The server has no space left for this video');
    const stop = new AbortController();
    let watchdog: NodeJS.Timeout | undefined;
    const alive = () => { clearTimeout(watchdog); watchdog = setTimeout(() => stop.abort(new Error('Zoom stopped sending')), 60_000); };
    try {
      let at = await storage.partSize(key);
      const open = async (fresh: boolean) => {
        const s = await this.source(row, cfg, fresh);
        if (!zoomFileUrl(s.url)) throw new Final('The file address is not a Zoom address');
        alive();
        return publicFetch(s.url, { signal: stop.signal, headers: { Authorization: `Bearer ${s.token}`, ...(at ? { Range: `bytes=${at}-` } : {}) } });
      };
      let res = await open(false);
      if (res.status === 401 || res.status === 403) { await res.body?.cancel().catch(() => undefined); res = await open(true); }
      if (res.status === 404 || res.status === 410) throw new Final('This recording is no longer on Zoom');
      if (res.status === 416) { await storage.dropPart(key); throw new Error('The copy starts again from the beginning'); }
      if (!res.ok || !res.body) throw new Error(`Zoom answered HTTP ${res.status}`);
      if (at && res.status !== 206) { await storage.dropPart(key); at = 0; }
      const length = Number(res.headers.get('content-length')) || 0;
      const total = length ? at + length : 0;
      if (total > MAX_VIDEO_BYTES) throw tooBig();
      let wait: Uint8Array[] = [], size = 0, told = Date.now();
      const save = async () => {
        if (!size) return;
        const piece = Buffer.concat(wait);
        // An MP4 file says "ftyp" right at its start; a sign-in or error page does not.
        if (at === 0 && piece.subarray(4, 8).toString('latin1') !== 'ftyp') throw new Error('Zoom did not send a video file');
        const now = await storage.appendPart(key, at, piece);
        if (now !== at + piece.length) throw new Error('The copy was interrupted');
        at = now; wait = []; size = 0;
        if (Date.now() - told > 3000) {
          told = Date.now();
          const still = await this.db.tenant((tx) => tx.classRecording.updateMany({ where: { id: row.id, status: 'copying' }, data: { copiedBytes: at, heartbeatAt: new Date() } }));
          if (!still.count) throw new Final('Left out while it was being copied');
        }
      };
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        alive();
        wait.push(chunk); size += chunk.length;
        if (at + size > MAX_VIDEO_BYTES) throw tooBig();
        if (size >= PIECE) await save();
      }
      await save();
      if (!at || (total && at !== total)) throw new Error('The connection to Zoom was cut off');
      clearTimeout(watchdog);
      await storage.finishPartChunked(key);
    } finally { clearTimeout(watchdog); }
  }

  /** The copy is complete: the class video appears in the course, or waits for a check. */
  private async finish(row: RecordingRow, key: string) {
    const bytes = await storage.chunkedSize(key);
    const kept = await this.db.tenant(async (tx) => {
      const status = row.review ? 'review' : 'ready';
      const mine = await tx.classRecording.updateMany({ where: { id: row.id, status: 'copying' }, data: { status, copiedBytes: bytes, fileBytes: bytes, sourceEnc: null, error: null, doneAt: new Date() } });
      if (!mine.count) return false;
      const last = await tx.classVideo.aggregate({ where: { packageId: row.packageId!, isArchived: false }, _max: { position: true } });
      await tx.classVideo.create({ data: {
        id: row.videoId!, tenantId: row.tenantId, workspaceId: row.workspaceId!, packageId: row.packageId!, eventId: row.eventId, title: row.title, source: 'upload', uploadStatus: status,
        fileKey: key, fileBytes: bytes, fileTotal: bytes, mimeType: 'video/mp4', durationSec: row.durationSec || null, position: (last._max.position ?? -1) + 1, createdById: row.ownerId,
      } });
      if (!row.review) await addAsLesson(tx, { id: row.videoId!, packageId: row.packageId!, title: row.title });
      const course = await tx.package.findUniqueOrThrow({ where: { id: row.packageId! }, select: { name: true } });
      await this.db.audit(tx, { workspaceId: row.workspaceId, entity: 'class_video', entityId: row.videoId!, action: 'class_video.recorded', newValue: { title: row.title, course: course.name, bytes, review: row.review } });
      if (row.ownerId) await notify(tx, [row.ownerId], { type: 'assignment', title: row.review ? `Check a class recording: ${row.title}` : `Class recording added: ${row.title}`, body: row.review ? `Students of ${course.name} see it after you approve it.` : `Students of ${course.name} can watch it now.`, link: '/app/videos?tab=recordings' });
      return true;
    });
    if (!kept) await storage.remove(key);
  }

  private async failed(row: RecordingRow, error: string, final: boolean) {
    const next = final ? null : retryAt(row.attempts);
    await this.db.tenant(async (tx) => {
      const mine = await tx.classRecording.updateMany({ where: { id: row.id, status: 'copying' }, data: { status: next ? 'waiting' : 'failed', error, ...(next ? { nextAttemptAt: next } : {}) } });
      if (mine.count && !next && row.ownerId) await notify(tx, [row.ownerId], { type: 'assignment', title: `Class recording not added: ${row.title}`, body: error, link: '/app/videos?tab=recordings' });
    });
  }
}
