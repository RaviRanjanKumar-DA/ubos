import {
  BOOK_ACCOUNTS, BOOK_LIMITS, categoryCode, dayBefore, DEFAULT_MODES, financialYear, ownCode, POSTING_KINDS, postCommission, postCommissionPaid, postCounterCount, postCounterMove, postExpense, postInvoice, postNote, postPayment, postPayroll, postPayrollPaid, postPurchase, postRefund, postSupplierPayment, stockPostings, systemAccounts,
  type Balances, type BookAccount, type BookGroup, type BookLine, type BookMap, type MoneyLeg, type Posting,
} from '@ubos/shared';
import type { BooksSetting, Payslip } from '@prisma/client';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { istDate } from '../../common/ist';
import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';

export const VIEW = 'books.view', MANAGE = 'books.manage';
const MOST = 50_000, DAY_MS = 86_400_000;
export const today = () => istDate(new Date());
export const refuse = (code: string, message: string): never => { throw new BadRequestException({ code, message }); };

/** The books show money of every business line and the salaries, so only somebody who may see the whole organization opens them. */
export function whole(perm: typeof VIEW | typeof MANAGE) {
  if (auth().permissions[perm] !== 'ORGANIZATION') throw new ForbiddenException({ code: 'WHOLE_ORGANIZATION', message: 'The books cover the whole organization. Ask your administrator for this right with “whole organization”.' });
}
/** Everything written to the books waits here, so that a year cannot be closed in the middle of it. */
export const lockBooks = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`books:${tenantId()}`}))`;

export interface Setup { setting: BooksSetting; accounts: Map<string, BookAccount>; map: BookMap; closedOn: string | null }
export async function setupOf(tx: Tx): Promise<Setup> {
  const setting = await tx.booksSetting.findUnique({ where: { tenantId: tenantId() } });
  if (!setting) throw new NotFoundException({ code: 'NOT_STARTED', message: 'The books have not been started yet' });
  const [own, categories, close, matches] = await Promise.all([
    tx.booksAccount.findMany(), tx.expenseCategory.findMany({ select: { id: true, name: true } }), lastClose(tx, '9999'),
    // A payment that was found on a statement lies in the account of that statement.
    tx.bankMatch.findMany({ where: { NOT: { postingKey: { startsWith: 'entry:' } } }, select: { postingKey: true, line: { select: { account: true } } } }),
  ]);
  const accounts = new Map<string, BookAccount>(systemAccounts().map((a) => [a.code, a]));
  for (const a of own) accounts.set(ownCode(a.id), { code: ownCode(a.id), name: a.name, group: a.group as BookGroup, money: a.group === 'bank', own: true, last4: a.last4, archived: a.isArchived });
  for (const c of categories) accounts.set(categoryCode(c.id), { code: categoryCode(c.id), name: c.name, group: 'expense', money: false });
  const modes = { ...DEFAULT_MODES, ...(setting.modes as Record<string, string>) }, put = setting.categories as Record<string, string>, moved = new Map(matches.map((m) => [m.postingKey, m.line.account]));
  const known = (code: string | undefined, other: string) => (code && accounts.has(code) ? code : other);
  return { setting, accounts, closedOn: close?.closesOn ?? null, map: { mode: (m) => known(modes[m], 'bank'), category: (id) => known(put[id], accounts.has(categoryCode(id)) ? categoryCode(id) : 'rounding'), moved: (k) => moved.get(k) } };
}
export const lastClose = (tx: Tx, before: string) => tx.booksClose.findFirst({ where: { reopenedAt: null, closesOn: { lt: before } }, orderBy: { closesOn: 'desc' } });
export const toMap = (v: Prisma.JsonValue): Balances => new Map(Object.entries(v as Record<string, number>));

/** Balances to start from, and every posting after them up to `to`. Closed years are not worked out again. */
export async function booksFrom(tx: Tx, s: Setup, from: string, to: string): Promise<{ start: Balances; list: Posting[] }> {
  const close = await lastClose(tx, from);
  const first = close ? new Date(Date.parse(close.closesOn) + DAY_MS).toISOString().slice(0, 10) : s.setting.startsOn, start = close ? toMap(close.balances) : new Map<string, number>();
  return { start, list: await postings(tx, s, first, to, start.get('stock') ?? 0) };
}

const DUES = ['PF', 'ESI', 'PT', 'TDS'];
const amount = (v: Prisma.JsonValue, only?: string[]) => (v as unknown as { code: string; amountPaise: number }[]).filter((l) => !only || only.includes(l.code)).reduce((n, l) => n + l.amountPaise, 0);
const GST = { cgstPaise: true, sgstPaise: true, igstPaise: true, taxablePaise: true, totalPaise: true } as const;
const taxed = (v: { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number }) => { const gst = v.cgstPaise + v.sgstPaise + v.igstPaise; return { taxable: v.taxablePaise, gst, round: v.totalPaise - v.taxablePaise - gst, total: v.totalPaise }; };

/** Every paper from `from` to `to`, as double entry. This is the only place where the books read other parts of UBOS. */
export async function postings(tx: Tx, s: Setup, from: string, to: string, stockBefore = 0): Promise<Posting[]> {
  if (from > to) return [];
  const at = { gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(Date.parse(`${to}T00:00:00+05:30`) + DAY_MS) }, days = { gte: from, lte: to }, take = MOST + 1, m = s.map, out: Posting[] = [];
  const few = <T>(rows: T[]) => { if (rows.length > MOST) refuse('TOO_MANY', 'There are too many papers in this time for one report. Choose a shorter time, or close the finished years first.'); return rows; };
  const month = (d: string) => d.slice(0, 7);

  for (const i of few(await tx.invoice.findMany({ where: { status: 'issued', issuedAt: at }, take, select: { ...GST, id: true, number: true, issuedAt: true, workspaceId: true, customerName: true } }))) out.push(postInvoice({ key: `inv:${i.id}`, day: istDate(i.issuedAt!), ref: i.number ?? '', ws: i.workspaceId, party: i.customerName, link: `/app/invoices/${i.id}` }, taxed(i)));
  for (const c of few(await tx.creditNote.findMany({ where: { status: 'issued', OR: [{ issuedAt: at }, { refundedAt: at }] }, take, select: { ...GST, id: true, kind: true, number: true, issuedAt: true, refundedAt: true, refundPaise: true, refundMode: true, refundReference: true, workspaceId: true, invoice: { select: { id: true, number: true, customerName: true } } } }))) {
    const h = { ref: c.number, ws: c.workspaceId, party: c.invoice.customerName, text: c.invoice.number ?? '', link: `/app/invoices/${c.invoice.id}` }, day = istDate(c.issuedAt), back = c.refundedAt && istDate(c.refundedAt);
    if (day >= from && day <= to) out.push(postNote({ ...h, key: `cn:${c.id}`, day }, c.kind === 'debit' ? 'debit' : 'credit', taxed(c)));
    if (c.refundPaise && back && back >= from && back <= to) out.push(postRefund({ ...h, key: `ref:${c.id}`, day: back, bankRef: c.refundReference }, m, c.refundMode ?? 'bank', c.refundPaise));
  }
  const names = async (ids: string[]) => new Map((await tx.customer.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const paid = few(await tx.payment.findMany({ where: { isVoided: false, receivedAt: at }, take, select: { id: true, amountPaise: true, mode: true, reference: true, receivedAt: true, receiptNumber: true, workspaceId: true, customerId: true, leadId: true, invoiceId: true } })), who = await names(paid.map((p) => p.customerId));
  for (const p of paid) out.push(postPayment({ key: `pay:${p.id}`, day: istDate(p.receivedAt), ref: p.receiptNumber ?? '', ws: p.workspaceId, party: who.get(p.customerId) ?? null, text: p.reference ?? '', bankRef: p.reference, link: p.invoiceId ? `/app/invoices/${p.invoiceId}` : p.leadId ? `/app/leads/${p.leadId}` : undefined }, m, p.mode, p.amountPaise, !!p.invoiceId));
  // Money that came in with no bill: event tickets, and store orders that were paid but never billed.
  for (const r of few(await tx.eventRegistration.findMany({ where: { paidAt: at, amountPaise: { gt: 0 } }, take, select: { id: true, name: true, amountPaise: true, paidAt: true, paymentRef: true, paymentMode: true, eventId: true, event: { select: { workspaceId: true, title: true } } } })))
    out.push(postPayment({ key: `tick:${r.id}`, day: istDate(r.paidAt!), ref: '', ws: r.event.workspaceId, party: r.name, text: r.event.title, bankRef: r.paymentRef, link: `/app/events/${r.eventId}` }, m, r.paymentMode ?? 'online', r.amountPaise, false));
  for (const o of few(await tx.storeOrder.findMany({ where: { paidAt: at, paidPaise: { gt: 0 }, invoiceId: null }, take, select: { id: true, name: true, paidPaise: true, refundPaise: true, paidAt: true, paymentRef: true, workspaceId: true } })))
    if (o.paidPaise > o.refundPaise) out.push(postPayment({ key: `shop:${o.id}`, day: istDate(o.paidAt!), ref: '', ws: o.workspaceId, party: o.name, bankRef: o.paymentRef, link: `/app/store?order=${o.id}` }, m, 'online', o.paidPaise - o.refundPaise, false));

  for (const e of few(await tx.expense.findMany({ where: { isVoided: false, spentAt: at }, take, select: { id: true, categoryId: true, spentAt: true, amountPaise: true, gstPaise: true, vendor: true, description: true, mode: true, reference: true, workspaceId: true } })))
    out.push(postExpense({ key: `exp:${e.id}`, day: istDate(e.spentAt), ref: '', ws: e.workspaceId, party: e.vendor, text: e.description, bankRef: e.reference, link: '/app/expenses' }, m, e.categoryId, e.mode, e.amountPaise, e.gstPaise));
  for (const b of few(await tx.purchaseBill.findMany({ where: { status: 'open', billedOn: days }, take, select: { ...GST, id: true, kind: true, number: true, billedOn: true, workspaceId: true, gstClaimable: true, reverseCharge: true, supplier: { select: { name: true } } } }))) {
    const h = { key: `pb:${b.id}`, day: b.billedOn, ref: b.number, ws: b.workspaceId, party: b.supplier.name, link: '/app/purchases' };
    // What was owed before UBOS was used is no purchase of this time.
    out.push(b.kind === 'opening' ? { ...h, kind: 'purchase', text: 'Owed from before', lines: [{ a: 'capital', p: b.totalPaise }, { a: 'suppliers', p: -b.totalPaise }] } : postPurchase(h, taxed(b), { claimable: b.gstClaimable, reverse: b.reverseCharge }));
  }
  for (const r of few(await tx.purchaseReturn.findMany({ where: { returnedOn: days }, take, select: { ...GST, id: true, number: true, returnedOn: true, workspaceId: true, bill: { select: { gstClaimable: true, reverseCharge: true, number: true, supplier: { select: { name: true } } } } } })))
    out.push(postPurchase({ key: `pr:${r.id}`, day: r.returnedOn, ref: r.number, ws: r.workspaceId, party: r.bill.supplier.name, text: r.bill.number, link: '/app/purchases' }, taxed(r), { claimable: r.bill.gstClaimable, reverse: r.bill.reverseCharge }, -1));
  for (const p of few(await tx.supplierPayment.findMany({ where: { isVoided: false, paidOn: days }, take, select: { id: true, kind: true, amountPaise: true, tdsPaise: true, mode: true, reference: true, paidOn: true, workspaceId: true, supplier: { select: { name: true } } } })))
    out.push(postSupplierPayment({ key: `sp:${p.id}`, day: p.paidOn, ref: '', ws: p.workspaceId, party: p.supplier.name, text: p.reference ?? '', bankRef: p.reference, link: '/app/purchases' }, m, p.kind === 'refund' ? 'refund' : 'paid', p.mode, p.amountPaise, p.tdsPaise));

  if (s.setting.payroll) for (const r of await tx.payrollRun.findMany({ where: { status: { in: ['approved', 'paid'] }, OR: [{ month: { gte: month(from), lte: month(to) } }, { paidAt: at }] }, include: { payslips: true } })) {
    const last = new Date(Date.UTC(Number(r.month.slice(0, 4)), Number(r.month.slice(5)), 0)).toISOString().slice(0, 10), sum = (f: (p: Payslip) => number) => r.payslips.reduce((n, p) => n + f(p), 0), h = { ref: r.month, ws: null, text: `${r.payslips.length} payslips`, link: '/app/hr' };
    const dues = sum((p) => amount(p.deductions, DUES)), day = r.paidAt && istDate(r.paidAt);
    if (last >= from && last <= to) out.push(postPayroll({ ...h, key: `run:${r.id}`, day: last }, { gross: sum((p) => p.grossPaise), dues, less: sum((p) => p.deductionsPaise) - dues, net: sum((p) => p.netPaise), employer: sum((p) => amount(p.employer)) }));
    if (r.status === 'paid' && day && day >= from && day <= to) out.push(postPayrollPaid({ ...h, key: `runpaid:${r.id}`, day, bankRef: r.paymentRef }, m, sum((p) => (p.hold ? 0 : p.netPaise))));
  }
  for (const x of few(await tx.posCashMove.findMany({ where: { createdAt: at }, take, select: { id: true, kind: true, amountPaise: true, reason: true, createdAt: true, shift: { select: { workspaceId: true } } } }))) out.push(postCounterMove({ key: `till:${x.id}`, day: istDate(x.createdAt), ref: '', ws: x.shift.workspaceId, text: x.reason, link: '/app/pos' }, x.kind === 'in' ? 'in' : 'out', x.amountPaise));
  for (const x of few(await tx.posShift.findMany({ where: { closedAt: at, countedPaise: { not: null }, expectedPaise: { not: null } }, take, select: { id: true, closedAt: true, countedPaise: true, expectedPaise: true, workspaceId: true } }))) if (x.countedPaise !== x.expectedPaise) out.push(postCounterCount({ key: `shift:${x.id}`, day: istDate(x.closedAt!), ref: '', ws: x.workspaceId, text: 'Counted at the end of the shift', link: '/app/pos' }, x.countedPaise! - x.expectedPaise!));
  const partners = await tx.partnerCommission.findMany({ where: { status: { in: ['approved', 'paid'] }, amountPaise: { gt: 0 }, OR: [{ decidedAt: at }, { paidAt: at }] }, take, select: { id: true, amountPaise: true, decidedAt: true, createdAt: true, paidAt: true, paidRef: true, status: true, workspaceId: true, partnerId: true } });
  const partner = new Map((await tx.partner.findMany({ where: { id: { in: [...new Set(partners.map((c) => c.partnerId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  for (const c of few(partners)) {
    const h = { ref: '', ws: c.workspaceId, party: partner.get(c.partnerId) ?? null, link: '/app/partners' }, day = istDate(c.decidedAt ?? c.createdAt), given = c.paidAt && istDate(c.paidAt);
    if (day >= from && day <= to) out.push(postCommission({ ...h, key: `com:${c.id}`, day }, c.amountPaise));
    if (c.status === 'paid' && given && given >= from && given <= to) out.push(postCommissionPaid({ ...h, key: `compaid:${c.id}`, day: given, bankRef: c.paidRef }, m, c.amountPaise));
  }

  const entries = few(await tx.booksEntry.findMany({ where: { isVoided: false, day: days }, take, orderBy: [{ day: 'asc' }, { createdAt: 'asc' }] })), opening = entries.find((e) => e.kind === 'opening');
  const head = (e: (typeof entries)[number]) => ({ key: `entry:${e.id}`, day: e.day, ref: e.number, ws: null, text: e.note });
  for (const e of entries) if (e.kind !== 'stock') out.push({ ...head(e), kind: 'entry', lines: (e.lines as unknown as BookLine[]).map((l) => (s.accounts.has(l.a) ? l : { ...l, a: 'rounding' })) });
  const before = stockBefore || ((opening?.lines as unknown as BookLine[] | undefined)?.find((l) => l.a === 'stock')?.p ?? 0);
  out.push(...stockPostings(entries.filter((e) => e.kind === 'stock').map((e) => ({ key: `entry:${e.id}`, day: e.day, ref: e.number, text: e.note, paise: Number(e.stockPaise ?? 0) })), before));
  return out;
}

/** Each movement of money in the books, as a bank statement would show it. */
export function legsOf(list: Posting[], accounts: Map<string, BookAccount>): MoneyLeg[] {
  return list.flatMap((x) => x.lines.filter((l) => accounts.get(l.a)?.money).map((l) => ({ key: x.kind === 'entry' ? `${x.key}@${l.a}` : x.key, day: x.day, paise: l.p, text: x.text || POSTING_KINDS[x.kind], party: x.party ?? null, ref: x.ref, bankRef: x.bankRef ?? null, cheque: !!x.cheque, account: l.a })));
}
export async function nextEntry(tx: Tx, day: string) {
  const fy = financialYear(new Date(`${day}T12:00:00+05:30`)), key = 'JV-BOOKS';
  const n = await tx.invoiceSeries.upsert({ where: { tenantId_prefix_fy: { tenantId: tenantId(), prefix: key, fy } }, create: { tenantId: tenantId(), prefix: key, fy, next: 2 }, update: { next: { increment: 1 } } });
  return `JV/${fy}/${String(n.next - 1).padStart(4, '0')}`;
}
/** An entry may only be written where the books are open, on accounts that exist, and both sides must be equal. */
export function checkEntry(s: Setup, day: string, lines: BookLine[], used: { stock?: boolean } = {}) {
  if (day < s.setting.startsOn) refuse('BEFORE_START', `The books start on ${s.setting.startsOn}`);
  if (day > today()) refuse('FUTURE_DATE', 'The date cannot be in the future');
  closed(s, day);
  for (const l of lines) {
    const a = s.accounts.get(l.a);
    if (!a || a.archived) refuse('ACCOUNT_NOT_FOUND', 'Choose an account from the list');
    if (l.a === 'earlier' || (l.a === 'stock' && !used.stock)) refuse('ACCOUNT_AUTO', `“${BOOK_ACCOUNTS[l.a as 'stock'].name}” is worked out by UBOS. Write down the value of the stock instead.`);
    if (!Number.isSafeInteger(l.p) || Math.abs(l.p) > BOOK_LIMITS.maxPaise) refuse('AMOUNT', 'That amount is too large');
  }
}
export function closed(s: Setup, day: string) { if (s.closedOn && day <= s.closedOn) refuse('YEAR_CLOSED', `The books are closed up to ${s.closedOn}. Open the year again first.`); }
export { dayBefore };
