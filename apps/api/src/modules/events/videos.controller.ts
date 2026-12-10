import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { MAX_VIDEO_BYTES, VIDEO_SOURCES, videoPlayer } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { RequireFeature, RequirePermission } from '../../common/auth.guard';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { storage } from '../../common/storage';
import { asTenant } from '../integration-runtime';
import { apiBase } from '../connected/providers';
import { checkPermit, sendVideo, streamPermit } from './video-files';

const MANAGE = 'events.manage';
const MAX_CHUNK = 8 * 1024 * 1024;
const VideoInput = z.object({
  packageId: z.string().uuid(), title: z.string().trim().min(2).max(160), description: z.string().trim().max(3000).nullable().optional(),
  source: z.enum(Object.keys(VIDEO_SOURCES) as [string, ...string[]]), url: z.string().trim().max(1000).nullable().optional(),
  eventId: z.string().uuid().nullable().optional(), durationSec: z.number().int().min(1).max(86_400).nullable().optional(), position: z.number().int().min(0).max(10_000).optional(),
});

type VideoRow = NonNullable<Awaited<ReturnType<Tx['classVideo']['findUnique']>>>;
const n = (v: bigint | number) => Number(v);

/** How a video plays for one viewer: our stream (uploads, with a signed expiring address), an embed, or a link. */
export function playable(v: VideoRow, org: string, viewer: string) {
  if (v.source === 'upload') {
    if (v.uploadStatus !== 'ready' || !v.fileKey) throw new BadRequestException({ code: 'VIDEO_NOT_READY', message: 'This video is still being uploaded' });
    return { kind: 'file' as const, src: `${apiBase()}/media/v1/${org}/videos/${v.id}?p=${streamPermit(v.tenantId, v.id, viewer)}` };
  }
  const p = videoPlayer(v.source, v.url);
  if (!p) throw new BadRequestException({ code: 'VIDEO_LINK_INVALID', message: 'This video link no longer works' });
  return p;
}

/** A customer's video, only while their access to its course is active (and the video is live). */
export async function customerVideo(tx: Tx, customerId: string, id: string) {
  const v = await tx.classVideo.findUnique({ where: { id } });
  const now = new Date();
  const ok = v && !v.isArchived && (v.source !== 'upload' || v.uploadStatus === 'ready') && (await tx.customerAccess.findFirst({
    where: { customerId, packageId: v.packageId, status: 'active', startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true },
  }));
  if (!ok) throw new NotFoundException({ code: 'VIDEO_NOT_FOUND', message: 'This video is not available to you' });
  return v!;
}

/** The packages a customer can watch now, with their videos and the customer's progress on each. */
export async function customerLibrary(tx: Tx, customerId: string) {
  const now = new Date();
  const access = await tx.customerAccess.findMany({ where: { customerId, status: 'active', startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { packageId: true, expiresAt: true, package: { select: { name: true } } } });
  const ids = [...new Set(access.map((a) => a.packageId))];
  if (!ids.length) return [];
  const videos = await tx.classVideo.findMany({ where: { packageId: { in: ids }, isArchived: false, OR: [{ source: { not: 'upload' } }, { uploadStatus: 'ready' }] }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  const views = await tx.videoView.findMany({ where: { customerId, videoId: { in: videos.map((v) => v.id) } } });
  const seen = new Map(views.map((v) => [v.videoId, v]));
  return ids.map((pid) => {
    const a = access.filter((x) => x.packageId === pid);
    const until = a.some((x) => !x.expiresAt) ? null : new Date(Math.max(...a.map((x) => x.expiresAt!.getTime())));
    const list = videos.filter((v) => v.packageId === pid).map((v) => ({ id: v.id, title: v.title, description: v.description, source: v.source, durationSec: v.durationSec, percent: seen.get(v.id)?.percent ?? 0, completed: !!seen.get(v.id)?.completedAt, lastAt: seen.get(v.id)?.lastAt ?? null }));
    return { packageId: pid, name: a[0].package.name, accessUntil: until, videos: list, done: list.filter((v) => v.completed).length };
  }).filter((c) => c.videos.length);
}

function readBody(req: Request, expected: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > expected) { req.destroy(); reject(new BadRequestException({ code: 'SIZE_MISMATCH', message: 'The chunk is larger than Content-Range says' })); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

/** Class videos of courses (packages): links or uploads, ordered, with who watched how much. Archived, never deleted. */
@Controller('api/v1')
@RequireFeature('module.crm')
export class VideosController {
  constructor(private db: DbService) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private async find(tx: Tx, id: string) {
    const v = await tx.classVideo.findUnique({ where: { id } });
    if (!v || v.isArchived || v.workspaceId !== auth().workspaceId) throw new NotFoundException({ code: 'VIDEO_NOT_FOUND', message: 'Video not found' });
    return v;
  }
  private async pkg(tx: Tx, id: string) {
    const p = await tx.package.findFirst({ where: { id, workspaceId: this.ws() }, select: { id: true, name: true } });
    if (!p) throw new BadRequestException({ code: 'PACKAGE_NOT_FOUND', message: 'That course is not in this business line' });
    return p;
  }
  private checkLink(source: string, url: string | null | undefined) {
    if (source === 'upload') return null;
    if (!videoPlayer(source, url ?? null)) throw new BadRequestException({ code: 'VIDEO_LINK_INVALID', message: `That is not a usable ${VIDEO_SOURCES[source as keyof typeof VIDEO_SOURCES]} address (it must start with https://)` });
    return url!;
  }
  private view(v: VideoRow, stats?: { viewers: number; completed: number; avgPercent: number }) {
    return { id: v.id, packageId: v.packageId, eventId: v.eventId, title: v.title, description: v.description, source: v.source, url: v.url, uploadStatus: v.uploadStatus, fileBytes: n(v.fileBytes), fileTotal: n(v.fileTotal), durationSec: v.durationSec, position: v.position, createdAt: v.createdAt, ...(stats ?? { viewers: 0, completed: 0, avgPercent: 0 }) };
  }

  @Get('videos/options')
  @RequirePermission(MANAGE)
  options() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => ({
      courses: (await tx.package.findMany({ where: { workspaceId: ws, isArchived: false, accessKind: { not: 'none' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, accessKind: true } })).map((p) => ({ value: p.id, label: p.name, kind: p.accessKind })),
      sources: Object.entries(VIDEO_SOURCES).map(([value, label]) => ({ value, label })), maxBytes: MAX_VIDEO_BYTES,
      events: (await tx.event.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { startsAt: 'desc' }, take: 50, select: { id: true, title: true } })).map((e) => ({ value: e.id, label: e.title })),
    }));
  }

  @Get('videos')
  @RequirePermission(MANAGE)
  list(@Query('packageId') packageId?: string) {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.classVideo.findMany({ where: { workspaceId: ws, isArchived: false, ...(packageId ? { packageId } : {}) }, orderBy: [{ packageId: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }], take: 1000 });
      const agg = rows.length ? await tx.videoView.groupBy({ by: ['videoId'], where: { videoId: { in: rows.map((r) => r.id) } }, _count: { _all: true, completedAt: true }, _avg: { percent: true } }) : [];
      const m = new Map(agg.map((a) => [a.videoId, { viewers: a._count._all, completed: a._count.completedAt, avgPercent: Math.round(a._avg.percent ?? 0) }]));
      return rows.map((v) => this.view(v, m.get(v.id)));
    });
  }

  @Post('videos')
  @RequirePermission(MANAGE)
  create(@Body() body: unknown) {
    const input = parse(VideoInput, body);
    return this.db.tenant(async (tx) => {
      const p = await this.pkg(tx, input.packageId);
      const url = this.checkLink(input.source, input.url);
      const last = await tx.classVideo.aggregate({ where: { packageId: p.id, isArchived: false }, _max: { position: true } });
      const v = await tx.classVideo.create({ data: {
        tenantId: tenantId(), workspaceId: this.ws(), packageId: p.id, eventId: input.eventId ?? null, title: input.title, description: input.description ?? null, source: input.source, url,
        uploadStatus: input.source === 'upload' ? 'uploading' : 'none', durationSec: input.durationSec ?? null, position: input.position ?? (last._max.position ?? -1) + 1, createdById: auth().userId,
      } });
      await this.db.audit(tx, { workspaceId: v.workspaceId, entity: 'class_video', entityId: v.id, action: 'class_video.created', newValue: { title: v.title, course: p.name, source: v.source } });
      return this.view(v);
    });
  }

  @Patch('videos/:id')
  @RequirePermission(MANAGE)
  update(@Param('id') id: string, @Body() body: unknown) {
    const input = parse(VideoInput.omit({ source: true }).partial(), body);
    return this.db.tenant(async (tx) => {
      const v = await this.find(tx, id);
      if (input.packageId) await this.pkg(tx, input.packageId);
      const url = input.url !== undefined ? this.checkLink(v.source, input.url) : undefined;
      return this.view(await tx.classVideo.update({ where: { id }, data: { packageId: input.packageId, title: input.title, description: input.description, url: url ?? undefined, eventId: input.eventId, durationSec: input.durationSec, position: input.position } }));
    });
  }

  @Post('videos/:id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  archive(@Param('id') id: string) {
    return this.db.tenant(async (tx) => {
      const v = await this.find(tx, id);
      await tx.classVideo.update({ where: { id }, data: { isArchived: true } });
      await this.db.audit(tx, { workspaceId: v.workspaceId, entity: 'class_video', entityId: id, action: 'class_video.archived', newValue: { title: v.title } });
      return { ok: true };
    });
  }

  /** Resumable upload in pieces (Content-Range: bytes start-end/total); the finished file is stored encrypted. */
  @Put('videos/:id/file')
  @RequirePermission(MANAGE)
  async upload(@Param('id') id: string, @Headers('content-range') range: string | undefined, @Headers('content-type') type: string | undefined, @Req() req: Request) {
    const m = (range ?? '').match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    if (!m) throw new BadRequestException({ code: 'RANGE_REQUIRED', message: 'Send Content-Range: bytes <start>-<end>/<total>' });
    const [start, end, total] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (total > MAX_VIDEO_BYTES || end < start || end >= total || end - start + 1 > MAX_CHUNK) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The video is too large (2 GB at most) or the piece is invalid' });
    if (!/^video\/(mp4|webm|quicktime|x-m4v|ogg)$/i.test(type ?? '')) throw new BadRequestException({ code: 'VIDEO_REQUIRED', message: 'Upload an MP4, WebM or MOV video' });
    const v = await this.db.tenant((tx) => this.find(tx, id));
    if (v.source !== 'upload') throw new BadRequestException({ code: 'NOT_UPLOAD', message: 'This video plays from a link' });
    if (v.uploadStatus === 'ready') return { status: 'ready', received: n(v.fileBytes) };
    const chunk = await readBody(req, end - start + 1);
    if (chunk.length !== end - start + 1) throw new BadRequestException({ code: 'SIZE_MISMATCH', message: 'The piece size does not match Content-Range' });
    const k = `${v.tenantId}/videos/${v.id}`;
    const received = await storage.appendPart(k, start, chunk);
    if (received < total) {
      await this.db.tenant((tx) => tx.classVideo.update({ where: { id }, data: { fileTotal: total, fileBytes: received, mimeType: type!.toLowerCase() } }));
      return { status: 'uploading', received };
    }
    const size = await storage.finishPartChunked(k);
    await this.db.tenant(async (tx) => {
      await tx.classVideo.update({ where: { id }, data: { uploadStatus: 'ready', fileKey: k, fileBytes: size, fileTotal: total, mimeType: type!.toLowerCase() } });
      await this.db.audit(tx, { workspaceId: v.workspaceId, entity: 'class_video', entityId: id, action: 'class_video.uploaded', newValue: { title: v.title, bytes: size } });
    });
    return { status: 'ready', received: size };
  }

  /** Where an interrupted upload continues from. */
  @Get('videos/:id/file')
  @RequirePermission(MANAGE)
  uploadState(@Param('id') id: string) {
    return this.db.tenant(async (tx) => {
      const v = await this.find(tx, id);
      return { status: v.uploadStatus, received: v.uploadStatus === 'ready' ? n(v.fileBytes) : await storage.partSize(`${v.tenantId}/videos/${v.id}`) };
    });
  }

  /** Staff preview, played the same way a customer sees it. */
  @Post('videos/:id/preview')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  preview(@Param('id') id: string) {
    return this.db.tenant(async (tx) => {
      const v = await this.find(tx, id);
      return playable(v, ctx().tenant!.slug, `staff:${auth().userId}`);
    });
  }

  @Get('videos/:id/viewers')
  @RequirePermission(MANAGE)
  viewers(@Param('id') id: string) {
    return this.db.tenant(async (tx) => {
      await this.find(tx, id);
      const rows = await tx.videoView.findMany({ where: { videoId: id }, orderBy: { lastAt: 'desc' }, take: 1000 });
      const cs = await tx.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId) } }, select: { id: true, code: true, name: true, mobile: true } });
      const by = new Map(cs.map((c) => [c.id, c]));
      return rows.map((r) => ({ customer: by.get(r.customerId) ?? null, opens: r.opens, percent: r.percent, secondsWatched: r.secondsWatched, completedAt: r.completedAt, firstAt: r.firstAt, lastAt: r.lastAt }));
    });
  }
}

/** Uploaded videos stream from here (/media/v1/<org>/videos/<id>?p=<permit>), for customers and staff previews alike. */
@Controller('media/v1')
export class VideoStreamController {
  constructor(private db: DbService) {}

  @Get(':org/videos/:id')
  stream(@Param('org') org: string, @Param('id') id: string, @Query('p') permit: string | undefined, @Headers('range') range: string | undefined, @Res() res: Response) {
    return asTenant(this.db, org, async (t) => {
      const viewer = checkPermit(t.id, id, permit);
      const v = await this.db.tenant(async (tx) => {
        const v = await tx.classVideo.findUnique({ where: { id } });
        if (!v || v.uploadStatus !== 'ready' || !v.fileKey) throw new NotFoundException({ code: 'VIDEO_NOT_FOUND', message: 'Video not found' });
        // A customer's permit stops working the moment their access ends or the video is archived.
        if (!viewer.startsWith('staff:')) await customerVideo(tx, viewer, id);
        return v;
      });
      await sendVideo(res, v.fileKey!, v.mimeType, range);
    });
  }
}
