import { withGst } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { ctx } from '../../common/context';
import { pagesBase } from '../../common/addresses';

export interface OrderLine { packageId: string; name: string; qty: number; unitPaise: number; gstBp: number; askedPaise: number }

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const isRegistered = async (tx: Tx, workspaceId: string) => !!(await tx.billingProfile.findUnique({ where: { workspaceId }, select: { gstin: true } }))?.gstin;
export const galleryUrl = (slug: string) => `${pagesBase()}/g/${ctx().tenant!.slug}/${slug}`;

const picked = { id: true, name: true, description: true, category: true, mrpPaise: true, offerPaise: true, gstRate: true, showInGallery: true, photoKey: true, photoType: true, updatedAt: true } as const;

/** Products of a business line, with the price a customer pays (GST included). */
export async function shopProducts(tx: Tx, workspaceId: string, ids?: string[]) {
  const registered = await isRegistered(tx, workspaceId);
  const rows = await tx.package.findMany({ where: { workspaceId, isArchived: false, ...(ids ? { id: { in: ids } } : {}) }, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: 5000, select: picked });
  return rows.map(({ mrpPaise, offerPaise, gstRate, photoKey, photoType, ...p }) => {
    const unitPaise = offerPaise ?? mrpPaise, gstBp = Math.round(Number(gstRate) * 100);
    return { ...p, unitPaise, gstBp, pricePaise: withGst(unitPaise, gstBp, registered), photoType: photoKey ? photoType ?? 'image/jpeg' : null };
  });
}
