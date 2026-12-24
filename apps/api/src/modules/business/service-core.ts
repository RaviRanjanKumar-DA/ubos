import type { Prisma, Tx } from '@ubos/database';
import { serviceOpen } from '@ubos/shared';
import type { Mailer } from '../../auth/mailer';
import { tenantId, type TenantInfo } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { notify } from '../../common/notify';
import { webBase } from '../connected/providers';
import { activePeople, holdersOf } from '../compliance/holders';

export type ServiceRow = Prisma.ServiceRequestGetPayload<object>;
export const ORDERS_LINK = '/app/business-setup?tab=orders';
export const partnerLink = (id: string) => `${webBase()}/service-partner?order=${id}`;

/** Messages and papers of a request, oldest message first. A shared paper the customer removed from the locker is left out. */
export async function thread(tx: Tx, requestId: string) {
  const [messages, papers] = await Promise.all([
    tx.serviceMessage.findMany({ where: { requestId }, orderBy: { createdAt: 'asc' }, take: 500, select: { id: true, by: true, author: true, body: true, createdAt: true } }),
    tx.servicePaper.findMany({ where: { requestId }, orderBy: { createdAt: 'asc' }, take: 200 }),
  ]);
  const ids = papers.map((p) => p.documentId).filter((x): x is string => !!x);
  const docs = new Map((ids.length ? await tx.businessDocument.findMany({ where: { id: { in: ids } }, select: { id: true, fileName: true } }) : []).map((d) => [d.id, d]));
  return {
    messages,
    papers: papers.filter((p) => !p.documentId || docs.has(p.documentId))
      .map((p) => ({ id: p.id, by: p.by, title: p.title, fileName: p.documentId ? docs.get(p.documentId)!.fileName : p.fileName, saved: !!p.savedAt, createdAt: p.createdAt })),
  };
}

/** The stored file behind a paper: the locker's current file for a shared paper, or the partner's own file. */
export async function paperFile(tx: Tx, requestId: string, paperId: string) {
  const p = await tx.servicePaper.findFirst({ where: { id: paperId, requestId } });
  if (!p) return null;
  if (!p.documentId) return { paper: p, file: { fileKey: p.fileKey!, fileName: p.fileName!, mimeType: p.mimeType! } };
  const d = await tx.businessDocument.findUnique({ where: { id: p.documentId } });
  return d ? { paper: p, file: d } : null;
}

/** Tells the people who manage Start a business (and the one who ordered) about news from the partner. */
export async function tellCustomer(tx: Tx, r: ServiceRow, title: string, body?: string) {
  const people = new Set(holdersOf(await activePeople(tx), ['business.manage']).map((p) => p.id));
  if (await tx.user.count({ where: { id: r.createdById, isActive: true } })) people.add(r.createdById);
  await notify(tx, [...people], { type: 'reminder', title, body, link: ORDERS_LINK });
}

/** Tells partners about work that reached them (paid online, marked paid by the owner, or without a service charge). Once each. */
export async function tellSetupPartners(db: DbService, mailer: Mailer, t: TenantInfo) {
  const rows = await db.tenant((tx) => tx.serviceRequest.findMany({ where: { status: 'new', partnerToldAt: null }, take: 50 }));
  for (const r of rows) {
    const claimed = await db.tenant((tx) => tx.serviceRequest.updateMany({ where: { id: r.id, partnerToldAt: null }, data: { partnerToldAt: new Date() } }));
    if (!claimed.count) continue;
    const p = await db.platform.setupPartner.findUnique({ where: { id: r.partnerId } });
    if (!p || p.status !== 'active') continue;
    await mailer.send(p.email, `New work ${r.number}: ${r.title}`, `Hello ${p.contactName || p.name},\n\n${t.name} has asked for: ${r.title}.\n\nPlease accept it or say no here:\n${partnerLink(r.id)}\n\nTheir papers and contact details open when you accept.`)
      // Not delivered: try again on the next run.
      .catch(() => db.tenant((tx) => tx.serviceRequest.updateMany({ where: { id: r.id }, data: { partnerToldAt: null } })));
  }
}

/** Mail to the partner about news on open work. A failed mail never undoes the customer's action. */
export async function mailPartner(db: DbService, mailer: Mailer, r: ServiceRow, orgName: string, news: string) {
  if (!serviceOpen(r.status) || !r.partnerToldAt) return;
  const p = await db.platform.setupPartner.findUnique({ where: { id: r.partnerId } });
  if (p?.status === 'active') await mailer.send(p.email, `${r.number}: ${news}`, `Hello ${p.contactName || p.name},\n\n${orgName}: ${news}.\n\nOpen the work:\n${partnerLink(r.id)}`).catch(() => undefined);
}

/** Keeps the Registrations list in step with the order, without undoing what the customer already marked done. */
export async function markStep(tx: Tx, stepKey: string, state: 'doing' | 'done', userId: string) {
  if (stepKey === 'other') return;
  const now = await tx.businessStepState.findUnique({ where: { tenantId_key: { tenantId: tenantId(), key: stepKey } } });
  if (now?.state === 'done' || now?.state === state) return;
  await tx.businessStepState.upsert({ where: { tenantId_key: { tenantId: tenantId(), key: stepKey } }, update: { state, updatedById: userId }, create: { tenantId: tenantId(), key: stepKey, state, updatedById: userId } });
}
