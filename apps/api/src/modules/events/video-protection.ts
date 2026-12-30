import { traineeOf, VIDEO_PROTECTION, watermarkText, type VideoProtection } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { ForbiddenException } from '../../http/exceptions';

/** How a business line guards its videos. */
export async function protectionOf(tx: Tx, workspaceId: string): Promise<VideoProtection> {
  return (await tx.videoProtection.findUnique({ where: { workspaceId }, select: { watermark: true, oneScreen: true, ownOnly: true } })) ?? VIDEO_PROTECTION;
}

/** The text over a customer's video, or null when the business line does not want one. */
export async function customerMark(tx: Tx, customerId: string, p: VideoProtection) {
  if (!p.watermark) return null;
  const userId = traineeOf(customerId);
  if (userId) return watermarkText({ ...(await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, mobile: true, email: true } })), code: 'Staff' });
  return watermarkText(await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { name: true, code: true, mobile: true, email: true } }));
}

/** The newest browser to open a video has the seat; an older one stops. */
export async function takeSeat(tx: Tx, tenantId: string, customerId: string, device: string) {
  await tx.videoSeat.upsert({ where: { tenantId_customerId: { tenantId, customerId } }, create: { tenantId, customerId, device }, update: { device, since: new Date() } });
}

export const seatLost = async (tx: Tx, tenantId: string, customerId: string, device: string | null) => {
  const seat = await tx.videoSeat.findUnique({ where: { tenantId_customerId: { tenantId, customerId } }, select: { device: true } });
  return !!seat && seat.device !== device;
};

export async function needSeat(tx: Tx, v: { tenantId: string; workspaceId: string }, customerId: string, device: string) {
  if ((await protectionOf(tx, v.workspaceId)).oneScreen && (await seatLost(tx, v.tenantId, customerId, device))) throw new ForbiddenException({ code: 'STREAM_TAKEN', message: 'Your videos are now playing on another device' });
}
