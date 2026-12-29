import type { PortalSetting } from '@prisma/client';
import type { Tx } from '@ubos/database';

export interface News { id: string; kind: 'message' | 'bill' | 'ticket' | 'document'; title: string; body: string; at: Date; tab: string }

/**
 * What is new for one customer, the newest first. Read from the saved rows themselves, so nothing has to remember to
 * announce anything, and only what the portal shows is ever in it.
 */
export async function newsFor(tx: Tx, customerId: string, s: PortalSetting, since: Date, take = 30): Promise<News[]> {
  const at = { gt: since }, lines = (await tx.lead.findMany({ where: { customerId, deletedAt: null }, distinct: ['workspaceId'], select: { workspaceId: true } })).map((l) => l.workspaceId);
  const [messages, bills, replies, docs] = await Promise.all([
    tx.portalMessage.findMany({ where: { withdrawnAt: null, createdAt: at, OR: [{ workspaceId: null }, { workspaceId: { in: lines } }] }, orderBy: { createdAt: 'desc' }, take }),
    s.showInvoices ? tx.invoice.findMany({ where: { customerId, status: 'issued', issuedAt: at }, orderBy: { issuedAt: 'desc' }, take, select: { id: true, number: true, issuedAt: true } }) : [],
    s.showTickets ? tx.ticketMessage.findMany({ where: { kind: 'reply', authorId: { not: null }, createdAt: at, ticket: { customerId } }, orderBy: { createdAt: 'desc' }, take, select: { id: true, body: true, createdAt: true, ticket: { select: { subject: true } } } }) : [],
    s.showDocuments ? tx.portalDocument.findMany({ where: { customerId, isArchived: false, createdAt: at }, orderBy: { createdAt: 'desc' }, take, select: { id: true, name: true, createdAt: true } }) : [],
  ]);
  return [
    ...messages.map((m): News => ({ id: `m:${m.id}`, kind: 'message', title: m.title, body: m.body, at: m.createdAt, tab: 'news' })),
    ...bills.map((b): News => ({ id: `b:${b.id}`, kind: 'bill', title: 'New bill', body: b.number ?? '', at: b.issuedAt!, tab: 'invoices' })),
    ...replies.map((r): News => ({ id: `t:${r.id}`, kind: 'ticket', title: `Answer: ${r.ticket.subject}`, body: r.body.slice(0, 300), at: r.createdAt, tab: 'tickets' })),
    ...docs.map((d): News => ({ id: `d:${d.id}`, kind: 'document', title: 'New document', body: d.name, at: d.createdAt, tab: 'documents' })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, take);
}
