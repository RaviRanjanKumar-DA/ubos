import { commissionOnTicket } from '../../common/affiliates';
import { EVENT_MODES, PAYMENT_HOLD_MIN } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { decrypt } from '../../auth/crypto';
import { activity } from '../../common/lead-ops';
import { notify } from '../../common/notify';
import { pagesBase } from '../../common/addresses';

type Ev = { title: string; mode: string; venue: string | null; joinUrl: string | null; startsAt: Date; endsAt: Date | null; slug: string };
type Reg = { name: string; status: string; amountPaise: number; tokenEnc: string };

export const ticketUrl = (org: string, token: string) => `${pagesBase()}/e/${org}/t/${token}`;
export const eventUrl = (org: string, slug: string) => `${pagesBase()}/e/${org}/${slug}`;
export const whenIst = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Seats in use: confirmed registrations plus unpaid ones still inside their payment hold. */
export async function seatsTaken(tx: Tx, eventId: string, now = new Date(), exceptId?: string) {
  return tx.eventRegistration.count({ where: { eventId, ...(exceptId ? { id: { not: exceptId } } : {}), OR: [{ status: 'confirmed' }, { status: 'pending', payExpiresAt: { gt: now } }] } });
}
export const holdUntil = () => new Date(Date.now() + PAYMENT_HOLD_MIN * 60_000);

/** The ticket email: what, when, where, and the ticket link (QR for the door, join link for online events). */
export function ticketMail(org: { slug: string; name: string }, e: Ev, r: Reg, lead = '') {
  const link = ticketUrl(org.slug, decrypt(r.tokenEnc));
  const where = e.mode === 'online' ? 'Online (the join link is on your ticket)' : e.venue || EVENT_MODES.in_person;
  const state = r.status === 'pending' ? `Your seat is held while you pay ${rupees(r.amountPaise)}. Pay from your ticket page:` : 'Your ticket (show the QR code at the entrance):';
  return {
    subject: `${lead}${e.title}: ${whenIst(e.startsAt)}`,
    text: [`Hello ${r.name},`, '', lead ? `A reminder that ${e.title} is coming up.` : `You are registered for ${e.title}.`, `When: ${whenIst(e.startsAt)}${e.endsAt ? ` to ${whenIst(e.endsAt)}` : ''} (India time)`, `Where: ${where}`, '', state, link, '', 'Thank you,', org.name].join('\n'),
  };
}

/** A registration is confirmed: note it on the lead's journey and tell the lead owner. */
export async function noteConfirmed(tx: Tx, e: { id: string; title: string; tenantId: string; workspaceId: string }, r: { id: string; tenantId: string; partnerId: string | null; leadId: string | null; name: string; amountPaise: number }, userId: string | null) {
  await commissionOnTicket(tx, e, r);
  if (!r.leadId) return;
  const lead = await tx.lead.findUnique({ where: { id: r.leadId }, select: { id: true, tenantId: true, workspaceId: true, ownerId: true } });
  if (!lead) return;
  await tx.leadActivity.create({ data: activity(lead, userId, { type: 'note', remark: `Registered for ${e.title}${r.amountPaise ? ` (paid ${rupees(r.amountPaise)})` : ''}`, data: { eventId: e.id } }) });
  if (lead.ownerId && lead.ownerId !== userId) await notify(tx, [lead.ownerId], { type: 'assignment', title: `${r.name} registered for ${e.title}`, body: r.amountPaise ? `Paid ${rupees(r.amountPaise)}` : 'Free registration', link: `/app/leads/${lead.id}` });
}

/**
 * Razorpay says a payment link was paid. Returns null when the link is not an event ticket. A repeated webhook changes
 * nothing; a payment after the seat was released still confirms (the money is in) and is flagged to the event's owner.
 */
export async function eventPaymentReceived(tx: Tx, linkId: string, pay: { id: string; amount: number }) {
  const r = await tx.eventRegistration.findFirst({ where: { payLinkId: linkId }, include: { event: true } });
  if (!r) return null;
  if (r.status === 'confirmed' && r.paidAt) return { duplicate: true as const };
  await tx.eventRegistration.update({ where: { id: r.id }, data: { status: 'confirmed', paidAt: new Date(), paymentRef: pay.id, paymentMode: 'online', amountPaise: pay.amount, cancelledAt: null } });
  await noteConfirmed(tx, r.event, { ...r, amountPaise: pay.amount }, null);
  const odd = r.status === 'cancelled' ? ' The registration had been cancelled; check this payment.' : pay.amount !== r.amountPaise ? ' The amount differs from the ticket price; check this payment.' : '';
  if (r.event.createdById) await notify(tx, [r.event.createdById], { type: 'assignment', title: `Ticket paid: ${r.event.title}`, body: `${r.name} paid ${rupees(pay.amount)} online.${odd}`, link: `/app/events/${r.event.id}` });
  return { registration: { ...r, status: 'confirmed', amountPaise: pay.amount }, event: r.event };
}
