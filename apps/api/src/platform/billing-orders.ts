import { appendAudit, type Prisma, type PrismaClient } from '@ubos/database';
import { OWNER_CYCLE_MONTHS, addMonths, financialYear, licenceAfterAdding } from '@ubos/shared';
import { planMonthlyPaise } from './adding-users';
import { platformSettings } from './billing-lifecycle';

type PTx = Prisma.TransactionClient;
export interface Party { name: string; gstin: string | null; stateCode: string | null; address: string | null; email?: string | null }
/** UBOS as seller on its invoice: the company profile at the time of issue (later edits do not change old invoices). */
export interface Seller extends Party {
  tradeName?: string | null; phone?: string | null; website?: string | null; pan?: string | null; cin?: string | null;
  bank?: { name: string | null; accountName: string | null; accountNumber: string; ifsc: string | null } | null; upiId?: string | null; terms?: string | null;
}

/** People who manage billing in an organization (they hear about payments and invoices). */
export async function billingAdmins(p: PTx | PrismaClient, tenantId: string) {
  return p.user.findMany({ where: { tenantId, isActive: true, roles: { some: { role: { permissions: { some: { isDeny: false, permission: { key: 'org.billing.manage' } } } } } } }, select: { id: true, email: true } });
}

/** UBOS's GST tax invoice for a paid order. Numbers run per financial year: UB/26-27/0001. Inside UBOS's state GST splits into CGST and SGST. */
async function issueInvoice(tx: PTx, order: { id: string; tenantId: string; items: Prisma.JsonValue; subtotalPaise: number; gstPaise: number; totalPaise: number; discountPaise: number; offerCode: string | null }, subscriptionId: string | null, paymentRef: string) {
  const s = await platformSettings(tx);
  const t = await tx.tenant.findUniqueOrThrow({ where: { id: order.tenantId } });
  const now = new Date();
  const fy = financialYear(now);
  const prefix = s.invoicePrefix || 'UB';
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ubos-invoice:${prefix}:${fy}`}))`;
  const n = (await tx.platformInvoice.count({ where: { fy, number: { startsWith: `${prefix}/${fy}/` } } })) + 1;
  const seller: Seller = {
    name: s.sellerName || 'UBOS', gstin: s.sellerGstin ?? null, stateCode: s.sellerStateCode ?? null, address: s.sellerAddress ?? null, email: s.sellerEmail ?? null,
    tradeName: s.sellerTradeName ?? null, phone: s.sellerPhone ?? null, website: s.sellerWebsite ?? null, pan: s.sellerPan ?? null, cin: s.sellerCin ?? null,
    bank: s.bankAccountNumber ? { name: s.bankName ?? null, accountName: s.bankAccountName ?? null, accountNumber: s.bankAccountNumber, ifsc: s.bankIfsc ?? null } : null,
    upiId: s.upiId ?? null, terms: s.invoiceTerms ?? null,
  };
  const buyer: Party = { name: t.billingName || t.name, gstin: t.gstin ?? null, stateCode: t.billingStateCode ?? (t.gstin ? t.gstin.slice(0, 2) : null), address: t.billingAddress ?? null };
  const intra = !!seller.stateCode && seller.stateCode === buyer.stateCode;
  const cgst = intra ? Math.floor(order.gstPaise / 2) : 0;
  return tx.platformInvoice.create({
    data: {
      tenantId: order.tenantId, orderId: order.id, subscriptionId, number: `${prefix}/${fy}/${String(n).padStart(4, '0')}`, fy,
      seller: seller as unknown as Prisma.InputJsonValue, buyer: buyer as unknown as Prisma.InputJsonValue, items: order.items as Prisma.InputJsonValue, placeOfSupply: buyer.stateCode,
      amountPaise: order.subtotalPaise + order.discountPaise, discountPaise: order.discountPaise, discountLabel: order.discountPaise ? (order.offerCode ? `Offer ${order.offerCode}` : 'Special price') : null, taxablePaise: order.subtotalPaise, cgstPaise: cgst, sgstPaise: intra ? order.gstPaise - cgst : 0, igstPaise: intra ? 0 : order.gstPaise,
      gstPaise: order.gstPaise, totalPaise: order.totalPaise, status: 'paid', paymentRef, issuedAt: now, paidAt: now,
    },
  });
}

/**
 * Applies a paid order (marked paid in the console, or paid online): licence lines switch the subscription to that plan and add
 * the licences and the time that was paid; the organization becomes active; UBOS issues its tax invoice. Only a pending order
 * is applied, so a repeated webhook or a second click changes nothing.
 */
export async function applyOrderPaid(tx: PTx, orderId: string, pay: { paymentRef: string; via: 'manual' | 'online'; actor: { type: 'platform_user' | 'system'; id?: string | null; ip?: string | null } }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`order-pay:${orderId}`}))`;
  const o = await tx.tenantOrder.findUnique({ where: { id: orderId } });
  if (!o) return { applied: false as const, reason: 'ORDER_NOT_FOUND' };
  if (o.status !== 'pending') return { applied: false as const, reason: 'ORDER_NOT_PENDING' };
  const items = o.items as { kind: string; planCode?: string | null; quantity: number; until?: string; upgrade?: true }[];
  const licences = items.filter((i) => i.kind === 'licence');
  let subId: string | null = null;
  // Two orders of one organization paid at the same moment are applied one after the other.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`licence:${o.tenantId}`}))`;
  const sub = await tx.subscription.findFirst({ where: { tenantId: o.tenantId }, orderBy: { currentPeriodEnd: 'desc' } });
  if (licences.length) {
    const plan = await tx.plan.findUniqueOrThrow({ where: { code: licences[0].planCode! } });
    const qty = licences.reduce((n, i) => n + i.quantity, 0);
    const now = new Date(), months = OWNER_CYCLE_MONTHS[o.cycle] ?? 12;
    const running = sub && sub.status === 'active' && sub.currentPeriodEnd > now ? sub : null;
    // A trial or an ended licence starts anew with the paid quantity. A renewal pays again for the licence count. Any other
    // order on a running licence adds users, and only paid days count (licence-adding.ts).
    let next = { licences: qty, end: addMonths(running?.currentPeriodEnd ?? now, months) };
    if (running && (o.purpose !== 'renewal' || running.licences > qty)) {
      const old = running.planId === plan.id ? null : await planMonthlyPaise(tx, o.tenantId, (await tx.plan.findUniqueOrThrow({ where: { id: running.planId } })).code);
      const price = old === null ? null : await planMonthlyPaise(tx, o.tenantId, plan.code);
      next = licenceAfterAdding({ now, end: running.currentPeriodEnd, licences: running.licences, months, lines: licences, renewal: o.purpose === 'renewal', ...(old && price && old < price ? { oldWorth: old / price } : {}) });
    } else if (!running && licences.some((l) => l.until)) {
      // Paid after the licence had ended: the new users get the days they paid for, from today.
      next = licenceAfterAdding({ now, end: now, licences: 0, months, lines: licences });
    }
    if (sub) {
      await tx.subscription.update({ where: { id: sub.id }, data: { planId: plan.id, licences: next.licences, status: 'active', trialEndsAt: null, currentPeriodEnd: next.end, period: o.cycle } });
      subId = sub.id;
    } else {
      subId = (await tx.subscription.create({ data: { tenantId: o.tenantId, planId: plan.id, period: o.cycle, licences: next.licences, status: 'active', currentPeriodEnd: next.end } })).id;
    }
    await tx.tenant.update({ where: { id: o.tenantId }, data: { status: 'active', statusChangedAt: new Date() } });
  } else subId = sub?.id ?? null;
  const inv = await issueInvoice(tx, o, subId, pay.paymentRef);
  if (o.offerId) await tx.platformOffer.updateMany({ where: { id: o.offerId }, data: { usedCount: { increment: 1 } } });
  await tx.tenantOrder.update({ where: { id: orderId }, data: { status: 'paid', paidAt: new Date(), paymentRef: pay.paymentRef, paidVia: pay.via, invoiceId: inv.id } });
  // Service charge of work a partner does (8.7): the request goes to the partner, who is told by the scheduler.
  if (o.purpose === 'service') await tx.serviceRequest.updateMany({ where: { orderId, status: 'awaiting_payment' }, data: { status: 'new' } });
  await appendAudit(tx, { tenantId: null, actorType: pay.actor.type, actorId: pay.actor.id ?? null, ip: pay.actor.ip ?? null, entity: 'order', entityId: orderId, action: 'platform.order_paid', newValue: { number: o.number, tenantId: o.tenantId, totalPaise: o.totalPaise, discountPaise: o.discountPaise, offer: o.offerCode, purpose: o.purpose, paymentRef: pay.paymentRef, via: pay.via, invoice: inv.number } });
  await appendAudit(tx, { tenantId: o.tenantId, actorType: pay.actor.type, actorId: pay.actor.id ?? null, entity: 'order', entityId: orderId, action: 'billing.order_paid', newValue: { number: o.number, totalPaise: o.totalPaise, via: pay.via, invoice: inv.number } });
  const admins = await billingAdmins(tx, o.tenantId);
  if (admins.length) await tx.notification.createMany({ data: admins.map((a) => ({ tenantId: o.tenantId, userId: a.id, type: 'billing', title: `Payment received for order ${o.number}`, body: `₹${(o.totalPaise / 100).toLocaleString('en-IN')} received. Invoice ${inv.number} is ready in Billing.`, link: '/app/billing' })) });
  return { applied: true as const, invoiceId: inv.id, invoiceNumber: inv.number };
}
