import { z } from 'zod';
import { buildGstr1, buildGstr3b, documentSeries, gstr1File, gstr1Issues, gstr1Rows, gstr3bRows, isQuarterEnd, periodRange, returnDueOn, setOff, tableOf, taxOf, toCsv, type Gstr1, type Gstr3b, type Inward, type SaleDoc, type SaleItem } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { istDate } from '../../common/ist';
import { perWorkspace } from '../../common/per-workspace';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';

const VIEW = 'gst.view', FILE = 'gst.file', MOST = 20_000, DAY_MS = 86_400_000;
const Gstin = z.string().trim().length(15);
const Period = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Choose a period');
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a day');
const Pick = z.object({ gstin: Gstin, period: Period });
const Setting = z.object({ gstin: Gstin, quarterly: z.boolean(), aboveFiveCrore: z.boolean() }).strict();
const Filed = z.object({ gstin: Gstin, kind: z.enum(['gstr1', 'gstr3b', 'iff']), period: Period, filedOn: Day, arn: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{15}$/, 'An ARN has 15 letters and digits').nullable().default(null) }).strict();

const today = () => istDate(new Date());
const span = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(new Date(`${to}T00:00:00+05:30`).getTime() + DAY_MS) });
type Row = { hsnSac: string | null; description: string; qty: number | null; gstBp: number; taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number };
const item = (i: Row): SaleItem => ({ hsn: i.hsnSac, description: i.description, qty: i.qty ?? 0, gstBp: i.gstBp, taxablePaise: i.taxablePaise, igstPaise: i.igstPaise, cgstPaise: i.cgstPaise, sgstPaise: i.sgstPaise });

interface Scope { lines: string[]; complete: boolean; legalName: string }
interface Report { from: string; to: string; quarterly: boolean; iff: boolean; docs: SaleDoc[]; numbers: { kind: SaleDoc['kind']; number: string; cancelled: boolean }[]; gstr1: Gstr1; gstr3b: Gstr3b | null }

/** GSTR-1 and GSTR-3B (8.21). A return covers every business line that bills with the same GSTIN. UBOS prepares it; it is filed on the GST portal. */
export class GstReturnsController {
  constructor(private db: DbService) {}

  /** The GSTINs of the business lines where this person may see returns. `complete` = they may see every line of that GSTIN. */
  private async scopes(tx: Tx) {
    const mine = new Set(await perWorkspace(auth(), VIEW, async (ws) => ws));
    const all = await tx.billingProfile.findMany({ where: { gstin: { not: null } }, orderBy: { createdAt: 'asc' }, select: { workspaceId: true, gstin: true, legalName: true } });
    const out = new Map<string, Scope>();
    for (const p of all) {
      const s = out.get(p.gstin!) ?? { lines: [], complete: true, legalName: p.legalName };
      if (mine.has(p.workspaceId)) s.lines.push(p.workspaceId); else s.complete = false;
      out.set(p.gstin!, s);
    }
    for (const [g, s] of out) if (!s.lines.length) out.delete(g);
    return out;
  }
  private async scope(tx: Tx, gstin: string) {
    const s = (await this.scopes(tx)).get(gstin);
    if (!s) throw new NotFoundException({ code: 'GSTIN_NOT_FOUND', message: 'None of your business lines bills with this GSTIN' });
    return s;
  }
  private whole(s: Scope) { if (!s.complete) throw new ForbiddenException({ code: 'NOT_ALL_LINES', message: 'Other business lines bill with this GSTIN too, and you cannot see them. Someone who sees all of them has to do this.' }); }
  private async setting(tx: Tx, gstin: string) {
    const s = await tx.gstSetting.findUnique({ where: { tenantId_gstin: { tenantId: tenantId(), gstin } } });
    return { quarterly: s?.quarterly ?? false, aboveFiveCrore: s?.aboveFiveCrore ?? false };
  }
  private few<T>(rows: T[]) { if (rows.length > MOST) throw new BadRequestException({ code: 'TOO_MANY', message: 'This period has more bills than UBOS can put in one return' }); return rows; }

  private async build(tx: Tx, gstin: string, period: string, s: Scope): Promise<Report> {
    // A filed return keeps the length it was filed with, also when the setting changes later.
    const filed = await tx.gstReturn.findMany({ where: { gstin } });
    const quarterly = filed.find((f) => f.period === period)?.quarterly ?? (await this.setting(tx, gstin)).quarterly;
    const iff = quarterly && !isQuarterEnd(period), { from, to } = periodRange(period, quarterly && !iff);
    if (from > today()) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'That period has not begun' });
    const workspaceId = { in: s.lines }, issuedAt = span(from, to), seller = { path: ['gstin'], equals: gstin };
    const invoices = this.few(await tx.invoice.findMany({ where: { workspaceId, status: { in: ['issued', 'cancelled'] }, issuedAt, seller }, orderBy: { issuedAt: 'asc' }, take: MOST + 1, include: { items: { orderBy: { position: 'asc' } } } }));
    const notes = this.few(await tx.creditNote.findMany({ where: { workspaceId, issuedAt, invoice: { seller } }, orderBy: { issuedAt: 'asc' }, take: MOST + 1, include: { items: { orderBy: { position: 'asc' } }, invoice: { select: { number: true, issuedAt: true, totalPaise: true, customerGstin: true, customerName: true, placeOfSupply: true, quoteId: true } } } }));
    const quoteIds = [...new Set([...invoices.map((i) => i.quoteId), ...notes.map((n) => n.invoice.quoteId)].filter((x): x is string => !!x))];
    // A bill made from a quote in another currency is an export (6.5).
    const abroad = new Set((quoteIds.length ? await tx.quote.findMany({ where: { id: { in: quoteIds }, currency: { not: 'INR' } }, select: { id: true } }) : []).map((q) => q.id));
    const sellerState = gstin.slice(0, 2);
    const docs: SaleDoc[] = [
      ...invoices.filter((i) => i.status === 'issued').map((i): SaleDoc => ({ id: i.id, kind: 'invoice', number: i.number!, day: istDate(i.issuedAt!), gstin: i.customerGstin, name: i.customerName, pos: i.placeOfSupply, sellerState, totalPaise: i.totalPaise, isExport: !!i.quoteId && abroad.has(i.quoteId), items: i.items.map(item) })),
      // A note without GST changes no tax, so it does not go into the return.
      ...notes.filter((n) => n.status === 'issued' && n.withGst).map((n): SaleDoc => ({ id: n.invoiceId, kind: n.kind === 'debit' ? 'debit' : 'credit', number: n.number, day: istDate(n.issuedAt), gstin: n.invoice.customerGstin, name: n.invoice.customerName, pos: n.invoice.placeOfSupply, sellerState, totalPaise: n.totalPaise, isExport: !!n.invoice.quoteId && abroad.has(n.invoice.quoteId), against: { number: n.invoice.number!, day: istDate(n.invoice.issuedAt!), totalPaise: n.invoice.totalPaise }, items: n.items.map(item) })),
    ];
    const numbers = [...invoices.map((i) => ({ kind: 'invoice' as const, number: i.number!, cancelled: i.status === 'cancelled' })), ...notes.map((n) => ({ kind: (n.kind === 'debit' ? 'debit' : 'credit') as 'debit' | 'credit', number: n.number, cancelled: n.status === 'cancelled' }))];
    const sent = new Set(iff ? [] : filed.filter((f) => f.kind === 'iff' && f.period >= from.slice(0, 7) && f.period < period).map((f) => f.period));
    const gstr1 = buildGstr1(docs, (d) => sent.has(d.day.slice(0, 7)));
    if (iff) return { from, to, quarterly, iff, docs, numbers, gstr1, gstr3b: null };
    const [bills, returns] = await Promise.all([
      tx.purchaseBill.findMany({ where: { workspaceId, kind: 'bill', status: 'open', billedOn: { gte: from, lte: to } }, take: MOST + 1, include: { items: true } }),
      tx.purchaseReturn.findMany({ where: { workspaceId, returnedOn: { gte: from, lte: to } }, take: MOST + 1, include: { bill: { include: { items: { select: { id: true, gstBp: true } } } } } }),
    ]);
    const bought: Inward[] = [
      ...this.few(bills).map((b): Inward => ({ sign: 1, gstin: b.supplierGstin, reverseCharge: b.reverseCharge, claimable: b.gstClaimable, items: b.items })),
      ...this.few(returns).map((r): Inward => ({ sign: -1, gstin: r.bill.supplierGstin, reverseCharge: r.bill.reverseCharge, claimable: r.bill.gstClaimable, items: (r.lines as unknown as { itemId: string; taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number }[]).map((l) => ({ ...l, gstBp: r.bill.items.find((i) => i.id === l.itemId)?.gstBp ?? 0 })) })),
    ];
    return { from, to, quarterly, iff, docs, numbers, gstr1, gstr3b: buildGstr3b(docs, bought, sellerState) };
  }

  private cash(g: Gstr3b) {
    const tax = { igstPaise: g.outward.igstPaise + g.zeroRated.igstPaise, cgstPaise: g.outward.cgstPaise, sgstPaise: g.outward.sgstPaise };
    return setOff(tax, g.itcNet, g.reverseCharge);
  }

  /** What the reader should look at before filing, beside the figures themselves. */
  private async watch(tx: Tx, gstin: string, s: Scope, r: Report) {
    const workspaceId = { in: s.lines }, filed = await tx.gstReturn.findMany({ where: { gstin } });
    const holds = (f: { period: string; quarterly: boolean; kind: string }, day: string) => { const p = periodRange(f.period, f.quarterly && f.kind !== 'iff'); return day >= p.from && day <= p.to; };
    const seller = { path: ['gstin'], equals: gstin };
    // Cancelled after the return that held it was filed: that return needs an amendment on the portal.
    const gone = await tx.invoice.findMany({ where: { workspaceId, status: 'cancelled', seller, cancelledAt: { gte: span(r.from, r.to).gte }, issuedAt: { lt: span(r.from, r.to).lt } }, take: 500, select: { id: true, number: true, issuedAt: true, cancelledAt: true } });
    const goneNotes = await tx.creditNote.findMany({ where: { workspaceId, status: 'cancelled', withGst: true, invoice: { seller }, cancelledAt: { gte: span(r.from, r.to).gte }, issuedAt: { lt: span(r.from, r.to).lt } }, take: 500, select: { invoiceId: true, number: true, issuedAt: true, cancelledAt: true } });
    const amend = [...gone.map((g) => ({ id: g.id, number: g.number!, at: g.issuedAt!, gone: g.cancelledAt! })), ...goneNotes.map((g) => ({ id: g.invoiceId, number: g.number, at: g.issuedAt, gone: g.cancelledAt! }))]
      .filter((d) => filed.some((f) => f.kind !== 'gstr3b' && holds(f, istDate(d.at)) && f.createdAt < d.gone)).map(({ id, number }) => ({ id, number }));
    if (r.iff) return { amend, lateBills: null, unpaid180: null, expenseGstPaise: 0 };

    // Bills typed in after the GSTR-3B of their own period was filed, and not since taken into a later one.
    const threeB = filed.filter((f) => f.kind === 'gstr3b');
    const first = threeB.map((f) => f.createdAt.getTime()).sort((a, b) => a - b)[0];
    const typed = first === undefined ? [] : await tx.purchaseBill.findMany({ where: { workspaceId, kind: 'bill', status: 'open', gstClaimable: true, createdAt: { gt: new Date(first) }, billedOn: { lt: r.from } }, take: 2000, select: { id: true, billedOn: true, createdAt: true, cgstPaise: true, sgstPaise: true, igstPaise: true, taxablePaise: true } });
    const late = typed.filter((b) => taxOf(b) > 0 && threeB.some((f) => holds(f, b.billedOn) && f.createdAt < b.createdAt) && !threeB.some((f) => f.createdAt > b.createdAt));
    const longAgo = new Date(Date.parse(r.to) - 180 * DAY_MS).toISOString().slice(0, 10);
    const open = await tx.purchaseBill.findMany({ where: { workspaceId, kind: 'bill', status: 'open', gstClaimable: true, reverseCharge: false, duePaise: { gt: 0 }, billedOn: { lt: longAgo } }, take: 2000, select: { duePaise: true, totalPaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true, taxablePaise: true } });
    const spent = await tx.expense.aggregate({ where: { workspaceId, isVoided: false, spentAt: span(r.from, r.to) }, _sum: { gstPaise: true } });
    return {
      amend,
      lateBills: late.length ? { count: late.length, taxPaise: late.reduce((n, b) => n + taxOf(b), 0) } : null,
      unpaid180: open.length ? { count: open.length, taxPaise: open.reduce((n, b) => n + Math.round((taxOf(b) * b.duePaise) / b.totalPaise), 0) } : null,
      expenseGstPaise: spent._sum.gstPaise ?? 0,
    };
  }

  start() {
    return this.db.tenant(async (tx) => {
      const scopes = await this.scopes(tx), names = new Map((await tx.workspace.findMany({ select: { id: true, name: true } })).map((w) => [w.id, w.name]));
      const rows = [];
      for (const [gstin, s] of scopes) rows.push({ gstin, legalName: s.legalName, lines: s.lines.map((l) => names.get(l) ?? ''), complete: s.complete, ...(await this.setting(tx, gstin)) });
      return { gstins: rows, today: today(), canFile: !!auth().permissions[FILE] };
    });
  }

  report(q: unknown) {
    const { gstin, period } = parse(Pick, q);
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx, gstin), r = await this.build(tx, gstin, period, s), { aboveFiveCrore } = await this.setting(tx, gstin);
      const filed = await tx.gstReturn.findMany({ where: { gstin, period }, select: { id: true, kind: true, filedOn: true, arn: true, figures: true } });
      return {
        gstin, period, from: r.from, to: r.to, quarterly: r.quarterly, iff: r.iff, complete: s.complete, over: r.to < today(), dueOn: { gstr1: returnDueOn(r.iff ? 'iff' : 'gstr1', period, r.quarterly, gstin.slice(0, 2)), gstr3b: returnDueOn('gstr3b', period, r.quarterly, gstin.slice(0, 2)) },
        gstr1: r.gstr1, series: documentSeries(r.numbers), gstr3b: r.gstr3b, setOff: r.gstr3b && this.cash(r.gstr3b), issues: gstr1Issues(r.iff ? r.docs.filter((d) => ['b2b', 'cdnr'].includes(tableOf(d))) : r.docs, aboveFiveCrore),
        watch: await this.watch(tx, gstin, s, r), filed, figures: this.figures(r),
      };
    });
  }

  /** Kept with a filed return, so a later change shows. */
  private figures(r: Report) {
    const sum = (list: { taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number }[]) => ({ taxablePaise: list.reduce((n, t) => n + t.taxablePaise, 0), taxPaise: list.reduce((n, t) => n + taxOf(t), 0) });
    const gstr1 = r.iff ? sum([...r.gstr1.b2b, ...r.gstr1.cdnr.map((d) => ({ ...d, rates: d.rates.map((x) => (d.kind === 'credit' ? { ...x, taxablePaise: -x.taxablePaise, igstPaise: -x.igstPaise, cgstPaise: -x.cgstPaise, sgstPaise: -x.sgstPaise } : x)) }))].flatMap((d) => d.rates)) : sum([r.gstr1.total]);
    const b = r.gstr3b;
    return { ...(r.iff ? { iff: gstr1 } : { gstr1 }), ...(b ? { gstr3b: { taxPaise: taxOf(b.outward) + taxOf(b.zeroRated) + taxOf(b.reverseCharge), creditPaise: taxOf(b.itcNet), cashPaise: this.cash(b).cashPaise } } : {}) } as Record<string, Record<string, number>>;
  }

  file(q: unknown) {
    const { gstin, period } = parse(Pick, q);
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx, gstin);
      this.whole(s);
      const r = await this.build(tx, gstin, period, s);
      await this.db.audit(tx, { entity: 'gst_return', entityId: `${gstin}:${period}`, action: 'gst_return.downloaded', newValue: { gstin, period, documents: r.docs.length } });
      return JSON.stringify(gstr1File(r.gstr1, { gstin, period, series: documentSeries(r.numbers), onlyB2b: r.iff }));
    });
  }

  csv(kind: 'gstr1' | 'gstr3b', q: unknown) {
    const { gstin, period } = parse(Pick, q);
    return this.db.tenant(async (tx) => {
      const r = await this.build(tx, gstin, period, await this.scope(tx, gstin));
      if (kind === 'gstr3b' && !r.gstr3b) throw new BadRequestException({ code: 'NOT_QUARTER_END', message: 'GSTR-3B is for the whole quarter' });
      return '\ufeff' + toCsv(kind === 'gstr1' ? gstr1Rows(r.gstr1, documentSeries(r.numbers)) : gstr3bRows(r.gstr3b!));
    });
  }

  saveSetting(body: unknown) {
    const { gstin, ...data } = parse(Setting, body);
    return this.db.tenant(async (tx) => {
      this.whole(await this.scope(tx, gstin));
      const old = await this.setting(tx, gstin);
      await tx.gstSetting.upsert({ where: { tenantId_gstin: { tenantId: tenantId(), gstin } }, create: { ...data, tenantId: tenantId(), gstin }, update: data });
      await this.db.audit(tx, { entity: 'gst_setting', entityId: gstin, action: 'gst_setting.saved', oldValue: old, newValue: data });
      return data;
    });
  }

  markFiled(body: unknown) {
    const input = parse(Filed, body);
    return this.db.tenant(async (tx) => {
      const s = await this.scope(tx, input.gstin);
      this.whole(s);
      const r = await this.build(tx, input.gstin, input.period, s);
      if (r.iff !== (input.kind === 'iff')) throw new BadRequestException({ code: 'WRONG_PERIOD', message: 'That return is not filed for this period' });
      if (r.to >= today()) throw new BadRequestException({ code: 'NOT_OVER', message: 'This period is not over yet' });
      if (input.filedOn <= r.to || input.filedOn > today()) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The filing date is after the period and not in the future' });
      const row = await tx.gstReturn.create({ data: { ...input, tenantId: tenantId(), quarterly: r.quarterly, figures: this.figures(r)[input.kind], filedById: auth().userId } });
      await this.db.audit(tx, { entity: 'gst_return', entityId: row.id, action: 'gst_return.filed', newValue: { gstin: row.gstin, kind: row.kind, period: row.period, filedOn: row.filedOn, arn: row.arn } });
      // With one GSTIN it is also the filing date on the "Start a business" page (8.1), so its reminder stops.
      if (row.kind !== 'iff' && (await this.scopes(tx)).size === 1) await tx.businessFiling.createMany({ data: [{ tenantId: tenantId(), key: `${row.kind}:${row.period}`, title: row.kind === 'gstr1' ? 'GSTR-1 (sales return)' : 'GSTR-3B (summary return and tax)', dueOn: returnDueOn(row.kind as 'gstr1' | 'gstr3b', row.period, row.quarterly, row.gstin.slice(0, 2)), doneOn: row.filedOn, reference: row.arn, doneById: auth().userId }], skipDuplicates: true });
      return { id: row.id };
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'ALREADY_FILED', message: 'This return is already marked as filed' }); throw e; });
  }

  /** Marked by mistake. A filed return itself cannot be taken back on the portal. */
  unmark(id: string) {
    return this.db.tenant(async (tx) => {
      const row = z.string().uuid().safeParse(id).success ? await tx.gstReturn.findUnique({ where: { id } }) : null;
      if (!row) throw new NotFoundException({ code: 'RETURN_NOT_FOUND', message: 'Return not found' });
      this.whole(await this.scope(tx, row.gstin));
      await tx.gstReturn.delete({ where: { id } });
      if ((await this.scopes(tx)).size === 1) await tx.businessFiling.deleteMany({ where: { key: `${row.kind}:${row.period}`, doneOn: row.filedOn } });
      await this.db.audit(tx, { entity: 'gst_return', entityId: id, action: 'gst_return.unmarked', oldValue: { gstin: row.gstin, kind: row.kind, period: row.period, filedOn: row.filedOn, arn: row.arn } });
      return { ok: true };
    });
  }
}

const file = (type: string, name: string) => ({ 'Content-Type': `${type}; charset=utf-8`, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
export const GstReturnsRoutes = controller({ prefix: 'api/v1/gst-returns', feature: 'svc.gst', create: (get) => new GstReturnsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: VIEW }, () => c.start());
  r.get('report', { perm: VIEW }, (req) => c.report(query(req)));
  r.get('gstr1.json', { perm: VIEW, headers: file('application/json', 'gstr1.json') }, (req) => c.file(query(req)));
  r.get('gstr1.csv', { perm: VIEW, headers: file('text/csv', 'gstr1.csv') }, (req) => c.csv('gstr1', query(req)));
  r.get('gstr3b.csv', { perm: VIEW, headers: file('text/csv', 'gstr3b.csv') }, (req) => c.csv('gstr3b', query(req)));
  r.put('settings', { perm: FILE }, (req) => c.saveSetting(req.body));
  r.post('filed', { perm: FILE }, (req) => c.markFiled(req.body));
  r.delete('filed/:id', { perm: FILE }, (req) => c.unmark(param(req, 'id')));
});
