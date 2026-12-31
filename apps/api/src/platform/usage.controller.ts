import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma } from '@ubos/database';
import { limitGb, MAX_LIMIT_GB, MEMBERSHIP_LIVE, usedPct } from '@ubos/shared';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { parse } from '../common/errors';
import { storage } from '../common/storage';
import { NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { PlatformGuard } from './console-guard';

const Gb = z.number().int().min(0).max(MAX_LIMIT_GB).nullable(), Limit = z.object({ videoLimitGb: Gb }).strict(), FilesLimit = z.object({ filesLimitGb: Gb }).strict();
type Counted = { tenantId: string; _count: { _all: number } };

/** Console (8.19): which organizations use which of the newer features, how much room their videos take, and the limits. Numbers only, never a customer's data. */
export class PlatformUsageController {
  constructor(private db: DbService) {}

  async list() {
    const p = this.db.platform, now = new Date(), by = { by: ['tenantId'] as ['tenantId'], _count: { _all: true as const } };
    const live = { status: { in: MEMBERSHIP_LIVE } };
    const [tenants, setting, videos, archived, students, files, ...counts] = await Promise.all([
      p.tenant.findMany({ where: { sandboxOfId: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, isInternal: true, status: true, videoLimitGb: true, filesLimitGb: true } }),
      p.platformSetting.findUnique({ where: { id: 'default' }, select: { videoLimitGb: true, filesLimitGb: true } }),
      p.classVideo.groupBy({ by: ['tenantId'], where: { isArchived: false }, _count: { _all: true }, _sum: { fileBytes: true } }),
      p.classVideo.groupBy({ by: ['tenantId'], where: { isArchived: true }, _sum: { fileBytes: true } }),
      p.$queryRaw<{ tenantId: string; n: number }[]>`SELECT "tenantId", count(DISTINCT "customerId")::int AS n FROM "CustomerAccess" WHERE status = 'active' AND ("expiresAt" IS NULL OR "expiresAt" > ${now}) GROUP BY 1`,
      p.sharedFileVersion.groupBy({ by: ['tenantId'], _sum: { bytes: true } }),
      p.course.groupBy({ ...by, where: { isPublished: true } }),
      p.assessment.groupBy({ ...by, where: { isArchived: false } }),
      p.batch.groupBy({ ...by, where: { isArchived: false } }),
      p.certificate.groupBy({ ...by, where: { status: 'valid' } }),
      p.membership.groupBy({ ...by, where: live }),
      p.checkoutOrder.groupBy({ ...by, where: { status: 'paid' } }),
      p.surveyResponse.groupBy({ ...by, where: { status: 'answered' } }),
      p.loyaltySetting.groupBy({ ...by, where: { enabled: true } }),
      p.partner.groupBy({ ...by, where: { refCode: { not: null }, status: 'active' } }),
      p.website.groupBy({ ...by, where: { isPublished: true } }),
      p.invoice.groupBy({ ...by, where: { leadId: null, status: 'issued', posSale: null } }),
      p.purchaseBill.groupBy({ ...by, where: { kind: 'bill', status: 'open' } }),
      p.gstReturn.groupBy(by),
      p.eInvoice.groupBy({ ...by, where: { status: 'registered' } }),
      p.ewayBill.groupBy({ ...by, where: { number: { not: null } } }),
      p.stockLot.groupBy(by),
      p.shipment.groupBy({ ...by, where: { awb: { not: null } } }),
      p.whatsAppOrder.groupBy(by),
      p.socialPostTarget.groupBy({ ...by, where: { state: 'posted' } }),
      p.reviewRequest.groupBy({ ...by, where: { status: 'sent' } }),
      p.jobCandidate.groupBy(by),
      p.sharedFile.groupBy({ ...by, where: { deletedAt: null } }),
      p.posSale.groupBy(by),
      p.storeOrder.groupBy({ ...by, where: { status: 'placed' } }),
      p.bankLine.groupBy(by),
      p.portalSession.groupBy({ ...by, where: { appSeenAt: { not: null }, revokedAt: null } }),
      p.communityPost.groupBy({ ...by, where: { deletedAt: null } }),
      p.trainingPerson.groupBy({ ...by, where: { removedAt: null } }),
      p.call.groupBy({ ...by, where: { campaignId: { not: null } } }),
      p.aiCallerCall.groupBy({ ...by, where: { status: { not: 'held' } } }),
      p.bulkMessageRecipient.groupBy({ ...by, where: { status: 'sent' } }),
      p.messageTemplate.groupBy({ ...by, where: { metaId: { not: null }, status: 'approved' } }),
      p.classRecording.groupBy({ ...by, where: { status: 'failed' } }),
    ]);
    const map = (rows: Counted[]) => new Map(rows.map((r) => [r.tenantId, r._count._all]));
    const [course, test, batch, certificate, membership, checkout, survey, loyalty, affiliate, website, directBill, purchase, gstReturn, einvoice, eway, lot, parcel, waOrder, social, review, candidate, sharedFile, posSale, storeOrder, bankLine, ownApp, communityPost, trainee, bulkCall, aiCall, bulkMessage, waTemplate, failed] = (counts as Counted[][]).map(map);
    const size = new Map(videos.map((v) => [v.tenantId, v])), old = new Map(archived.map((v) => [v.tenantId, Number(v._sum.fileBytes ?? 0)])), active = new Map(students.map((s) => [s.tenantId, s.n]));
    const standard = setting?.videoLimitGb ?? null, filesStandard = setting?.filesLimitGb ?? null, room = new Map(files.map((f) => [f.tenantId, Number(f._sum.bytes ?? 0)]));
    return {
      standardGb: standard, filesStandardGb: filesStandard, freeBytes: await storage.freeBytes(),
      rows: tenants.map((t) => {
        const v = size.get(t.id), bytes = Number(v?._sum.fileBytes ?? 0), gb = limitGb(t.videoLimitGb, standard), of = (m: Map<string, number>) => m.get(t.id) ?? 0;
        return {
          tenantId: t.id, name: t.name, isInternal: t.isInternal, status: t.status, videoBytes: bytes, archivedBytes: old.get(t.id) ?? 0, ownGb: t.videoLimitGb, limitGb: gb, usedPct: usedPct(bytes, gb), failedRecordings: of(failed),
          filesBytes: room.get(t.id) ?? 0, filesOwnGb: t.filesLimitGb, filesLimitGb: limitGb(t.filesLimitGb, filesStandard), filesPct: usedPct(room.get(t.id) ?? 0, limitGb(t.filesLimitGb, filesStandard)),
          uses: { students: active.get(t.id) ?? 0, course: of(course), video: v?._count._all ?? 0, test: of(test), batch: of(batch), certificate: of(certificate), membership: of(membership), checkout: of(checkout), bulkCall: of(bulkCall), aiCall: of(aiCall), directBill: of(directBill), posSale: of(posSale), storeOrder: of(storeOrder), bankLine: of(bankLine), ownApp: of(ownApp), purchase: of(purchase), gstReturn: of(gstReturn), einvoice: of(einvoice), eway: of(eway), lot: of(lot), parcel: of(parcel), waOrder: of(waOrder), bulkMessage: of(bulkMessage), waTemplate: of(waTemplate), social: of(social), review: of(review), candidate: of(candidate), sharedFile: of(sharedFile), trainee: of(trainee), communityPost: of(communityPost), loyalty: of(loyalty), survey: of(survey), affiliate: of(affiliate), website: of(website) },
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
