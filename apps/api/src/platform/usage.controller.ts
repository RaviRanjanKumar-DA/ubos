import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma } from '@ubos/database';
import { limitGb, MAX_LIMIT_GB, usedPct, type Use } from '@ubos/shared';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { parse } from '../common/errors';
import { storage } from '../common/storage';
import { NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { PlatformGuard } from './console-guard';
import { countUses, type PerTenant } from './usage-counts';

const Gb = z.number().int().min(0).max(MAX_LIMIT_GB).nullable(), Limit = z.object({ videoLimitGb: Gb }).strict(), FilesLimit = z.object({ filesLimitGb: Gb }).strict();

/** Console (8.19): which organizations use what, how much room their videos take, and the limits. Numbers only, never a customer's data. */
export class PlatformUsageController {
  constructor(private db: DbService) {}

  async list() {
    const p = this.db.platform, now = new Date();
    const [tenants, setting, videos, archived, files, recordings] = await Promise.all([
      p.tenant.findMany({ where: { sandboxOfId: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, isInternal: true, status: true, videoLimitGb: true, filesLimitGb: true } }),
      p.platformSetting.findUnique({ where: { id: 'default' }, select: { videoLimitGb: true, filesLimitGb: true } }),
      p.classVideo.groupBy({ by: ['tenantId'], where: { isArchived: false }, _sum: { fileBytes: true } }),
      p.classVideo.groupBy({ by: ['tenantId'], where: { isArchived: true }, _sum: { fileBytes: true } }),
      p.sharedFileVersion.groupBy({ by: ['tenantId'], _sum: { bytes: true } }),
      p.classRecording.groupBy({ by: ['tenantId'], where: { status: 'failed' }, _count: { _all: true } }),
    ]);
    const counts = await countUses(p, now), uses = Object.entries(counts) as [Use, PerTenant][], failed = new Map(recordings.map((r) => [r.tenantId, r._count._all]));
    const size = new Map(videos.map((v) => [v.tenantId, v])), old = new Map(archived.map((v) => [v.tenantId, Number(v._sum.fileBytes ?? 0)]));
    const standard = setting?.videoLimitGb ?? null, filesStandard = setting?.filesLimitGb ?? null, room = new Map(files.map((f) => [f.tenantId, Number(f._sum.bytes ?? 0)]));
    return {
      standardGb: standard, filesStandardGb: filesStandard, freeBytes: await storage.freeBytes(),
      rows: tenants.map((t) => {
        const v = size.get(t.id), bytes = Number(v?._sum.fileBytes ?? 0), gb = limitGb(t.videoLimitGb, standard);
        return {
          tenantId: t.id, name: t.name, isInternal: t.isInternal, status: t.status, videoBytes: bytes, archivedBytes: old.get(t.id) ?? 0, ownGb: t.videoLimitGb, limitGb: gb, usedPct: usedPct(bytes, gb), failedRecordings: failed.get(t.id) ?? 0,
          filesBytes: room.get(t.id) ?? 0, filesOwnGb: t.filesLimitGb, filesLimitGb: limitGb(t.filesLimitGb, filesStandard), filesPct: usedPct(room.get(t.id) ?? 0, limitGb(t.filesLimitGb, filesStandard)),
          uses: Object.fromEntries(uses.map(([k, m]) => [k, m.get(t.id) ?? 0])) as Record<Use, number>,
        };
      }),
    };
  }

  private audit(tx: Prisma.TransactionClient, tenantId: string | null, oldValue: number | null, newValue: number | null, of = 'video') {
    return appendAudit(tx, { tenantId, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: tenantId ? 'tenant' : 'platform_setting', entityId: tenantId ?? 'default', action: `platform.${of}_limit_changed`, oldValue: { gb: oldValue }, newValue: { gb: newValue } });
  }

  /** The limit of everybody without their own. */
  setStandard(body: unknown) {
    const { videoLimitGb } = parse(Limit, body);
    const gb = videoLimitGb || null; // 0 = no limit
    return this.db.platform.$transaction(async (tx) => {
      const old = await tx.platformSetting.findUnique({ where: { id: 'default' }, select: { videoLimitGb: true } });
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', videoLimitGb: gb }, update: { videoLimitGb: gb } });
      await this.audit(tx, null, old?.videoLimitGb ?? null, gb);
      return { standardGb: gb };
    });
  }

  setLimit(id: string, body: unknown) {
    const { videoLimitGb } = parse(Limit, body);
    return this.db.platform.$transaction(async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id: parse(z.string().uuid(), id) }, select: { videoLimitGb: true } });
      if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
      await tx.tenant.update({ where: { id }, data: { videoLimitGb } });
      await this.audit(tx, id, t.videoLimitGb, videoLimitGb);
      return { ownGb: videoLimitGb };
    });
  }

  /** The same two for shared files (8.29). */
  setFilesStandard(body: unknown) {
    const gb = parse(FilesLimit, body).filesLimitGb || null;
    return this.db.platform.$transaction(async (tx) => {
      const old = await tx.platformSetting.findUnique({ where: { id: 'default' }, select: { filesLimitGb: true } });
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', filesLimitGb: gb }, update: { filesLimitGb: gb } });
      await this.audit(tx, null, old?.filesLimitGb ?? null, gb, 'files');
      return { filesStandardGb: gb };
    });
  }
  setFilesLimit(id: string, body: unknown) {
    const { filesLimitGb } = parse(FilesLimit, body);
    return this.db.platform.$transaction(async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id: parse(z.string().uuid(), id) }, select: { filesLimitGb: true } });
      if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
      await tx.tenant.update({ where: { id }, data: { filesLimitGb } });
      await this.audit(tx, id, t.filesLimitGb, filesLimitGb, 'files');
      return { filesOwnGb: filesLimitGb };
    });
  }
}

export const PlatformUsageRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new PlatformUsageController(get(DbService)) }, (r, c) => {
  r.get('usage', { console: 'usage.view' }, () => c.list());
  r.put('usage/files-limit', { console: 'usage.manage' }, (req) => c.setFilesStandard(req.body));
  r.put('tenants/:id/files-limit', { console: 'usage.manage' }, (req) => c.setFilesLimit(param(req, 'id'), req.body));
  r.put('usage/video-limit', { console: 'usage.manage' }, (req) => c.setStandard(req.body));
  r.put('tenants/:id/video-limit', { console: 'usage.manage' }, (req) => c.setLimit(param(req, 'id'), req.body));
});
