import type { Prisma, PrismaClient } from '@ubos/database';
import { fits, limitGb, NEARLY_FULL_PCT, sizeText, usedPct } from '@ubos/shared';
import { BadRequestException } from '../http/exceptions';

type P = PrismaClient | Prisma.TransactionClient;

/** Room for class videos of one organization (8.19). `p` is the platform connection, so the organization is always named. */
export async function videoSpace(p: P, tenantId: string, except?: string) {
  const [t, s, sum] = await Promise.all([
    p.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { videoLimitGb: true } }),
    p.platformSetting.findUnique({ where: { id: 'default' }, select: { videoLimitGb: true } }),
    p.classVideo.aggregate({ where: { tenantId, isArchived: false, ...(except ? { id: { not: except } } : {}) }, _sum: { fileBytes: true } }),
  ]);
  return { usedBytes: Number(sum._sum.fileBytes ?? 0), limitGb: limitGb(t.videoLimitGb, s?.videoLimitGb) };
}

export const noRoomText = (gb: number) => `No room for this video: your licence includes ${sizeText(gb * 1024 ** 3)} for class videos. Archive old videos or ask UBOS for more space.`;

/** Refuses a video that does not fit. A video that is being replaced or continued does not count twice (`except`). */
export async function needVideoSpace(p: P, tenantId: string, bytes: number, except?: string) {
  const s = await videoSpace(p, tenantId, except);
  if (!fits(s.usedBytes, bytes, s.limitGb)) throw new BadRequestException({ code: 'VIDEO_SPACE_FULL', message: noRoomText(s.limitGb!) });
}

/** For the owner's dashboard: organizations whose video room is nearly full. */
export async function nearlyFull(p: P) {
  const [tenants, s, sums] = await Promise.all([
    p.tenant.findMany({ where: { sandboxOfId: null }, select: { id: true, videoLimitGb: true } }), p.platformSetting.findUnique({ where: { id: 'default' }, select: { videoLimitGb: true } }),
    p.classVideo.groupBy({ by: ['tenantId'], where: { isArchived: false }, _sum: { fileBytes: true } }),
  ]);
  const own = new Map(tenants.map((t) => [t.id, t.videoLimitGb]));
  return sums.filter((v) => own.has(v.tenantId) && (usedPct(Number(v._sum.fileBytes ?? 0), limitGb(own.get(v.tenantId), s?.videoLimitGb)) ?? 0) >= NEARLY_FULL_PCT).length;
}
