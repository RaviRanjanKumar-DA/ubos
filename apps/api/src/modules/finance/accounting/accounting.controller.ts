import { BadRequestException } from '../../../http/exceptions';
import { JwtService } from '../../../auth/jwt';
import type { Response } from 'express';
import { z } from 'zod';
import { DEFAULT_TALLY_MAPPING, DEFAULT_ZOHO_MAPPING, GST_RATES_BP, guessZohoTaxes, PAYMENT_MODES } from '@ubos/shared';
import type { Prisma } from '@ubos/database';
import { DbService } from '../../../common/db.service';
import { auth, tenantId } from '../../../common/context';
import { parse } from '../../../common/errors';
import { startState } from '../../connected/connected.controller';
import { AccountingService, checkTallyUrl, fyStart, tallyMapping, ZOHO_DCS, ZOHO_SCOPE, zohoAccounts, zohoCallback, zohoConfigured, zohoMapping, type TallySettings, type ZohoSettings } from './accounting.service';
import { controller, query } from '../../../http/router';

const PERM = 'finance.accounting';
const Ledger = z.string().trim().min(1).max(200);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ist = (d: string, end = false) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}+05:30`);
const modes = <T extends z.ZodTypeAny>(v: T) => z.object(Object.fromEntries(PAYMENT_MODES.map((m) => [m, v])) as Record<(typeof PAYMENT_MODES)[number], T>);

const TallyBody = z.object({
  url: z.string().trim().max(300),
  syncFrom: Day,
  mapping: z.object({
    company: z.string().trim().max(200).default(''), partyGroup: Ledger, partyName: z.enum(['name', 'name_code']),
    salesLedger: Ledger, cgstLedger: Ledger, sgstLedger: Ledger, igstLedger: Ledger, roundOffLedger: Ledger, inputGstLedger: Ledger,
    salesType: Ledger, creditType: Ledger.default('Credit Note'), receiptType: Ledger, paymentType: Ledger, modeLedgers: modes(Ledger),
    expenseLedgers: z.record(z.string().uuid(), z.string().trim().max(200)).default({}), includeExpenses: z.boolean(),
  }),
});
const TaxPair = z.object({ intra: z.string().trim().max(40).optional(), inter: z.string().trim().max(40).optional() });
const ZohoBody = z.object({
  organizationId: z.string().trim().max(40).optional(), syncFrom: Day, autoSync: z.boolean(),
  mapping: z.object({ taxes: z.partialRecord(z.enum(GST_RATES_BP.filter((r) => r > 0).map(String) as [string, ...string[]]), TaxPair).default({}), modes: modes(z.string().trim().min(1).max(60)), depositAccountId: z.string().trim().max(40).default(''), pullPayments: z.boolean() }),
});

export class AccountingController {
  constructor(private db: DbService, private svc: AccountingService, private jwt: JwtService) {}

  overview() {
    return this.db.tenant(async (tx) => {
      const [tally, zoho] = await Promise.all([this.svc.link(tx, 'tally'), this.svc.link(tx, 'zoho')]);
      const stats = await tx.accountingRecord.groupBy({ by: ['provider', 'state'], _count: true });
      const count = (p: string) => Object.fromEntries(stats.filter((s) => s.provider === p).map((s) => [s.state, s._count]));
      const zs = (zoho?.settings ?? {}) as ZohoSettings, ts = (tally?.settings ?? {}) as TallySettings;
      const categories = await tx.expenseCategory.findMany({ where: { isArchived: false }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
      return {
        defaultFrom: fyStart(), categories, dcs: Object.keys(ZOHO_DCS),
        tally: { saved: !!tally, url: ts.url ?? 'http://localhost:9000', mapping: tallyMapping(ts), syncFrom: tally?.syncFrom ?? null, lastSyncAt: tally?.lastSyncAt ?? null, lastError: tally?.lastError ?? null, records: count('tally') },
        zoho: {
          configured: zohoConfigured(), callbackUrl: zohoCallback(), status: zoho?.status ?? 'none', connectedAt: zoho?.connectedAt ?? null, organizationId: zs.organizationId ?? null, orgName: zs.orgName ?? null, organizations: zs.organizations ?? [],
          mapping: zohoMapping(zs), autoSync: zoho?.autoSync ?? false, syncFrom: zoho?.syncFrom ?? null, lastSyncAt: zoho?.lastSyncAt ?? null, lastError: zoho?.lastError ?? null, records: count('zoho'),
        },
        defaults: { tally: DEFAULT_TALLY_MAPPING, zoho: DEFAULT_ZOHO_MAPPING },
      };
    });
  }

  // ── Tally ──
  async saveTally(body: unknown) {
    const input = parse(TallyBody, body);
    const url = input.url ? await checkTallyUrl(input.url) : '';
    return this.db.tenant(async (tx) => {
      const settings = { url, mapping: input.mapping } as Prisma.InputJsonValue;
      const data = { settings, syncFrom: ist(input.syncFrom), status: 'active' };
      const row = await tx.accountingLink.upsert({ where: { tenantId_provider: { tenantId: tenantId(), provider: 'tally' } }, create: { tenantId: tenantId(), provider: 'tally', connectedById: auth().userId, connectedAt: new Date(), ...data }, update: data });
      await this.db.audit(tx, { entity: 'accounting_link', entityId: row.id, action: 'accounting.tally_saved', newValue: { url, syncFrom: input.syncFrom } });
      return { ok: true };
    });
  }

  testTally() { return this.svc.tallyTest(auth().userId); }

  pushTally() { return this.svc.tallyPush('manual', auth().userId); }

  async exportTally(part: string, from: string, to: string, fixed: string, res: Response) {
    if (part !== 'masters' && part !== 'vouchers') throw new BadRequestException({ code: 'BAD_PART', message: 'part is masters or vouchers' });
    const f = parse(Day, from), t = parse(Day, to);
    if (f > t) throw new BadRequestException({ code: 'BAD_RANGE', message: 'The start date is after the end date' });
    const xml = await this.svc.tallyExport(part, ist(f), ist(t, true), fixed === '1', auth().userId);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tally-${part}-${f}-to-${t}.xml"`);
    return xml;
  }

  // ── Zoho Books ──
  async startZoho(body: unknown, res: Response) {
    const { dc } = parse(z.object({ dc: z.string().refine((d) => !!ZOHO_DCS[d], 'Choose a data centre') }), body);
    if (!zohoConfigured()) throw new BadRequestException({ code: 'PROVIDER_NOT_CONFIGURED', message: 'Zoho Books has not been set up on the server yet (ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET)' });
    const state = await startState(this.jwt, res, 'zoho', dc);
    const url = new URL(`${zohoAccounts(dc)}/oauth/v2/auth`);
    url.search = new URLSearchParams({ client_id: process.env.ZOHO_CLIENT_ID!, redirect_uri: zohoCallback(), response_type: 'code', scope: ZOHO_SCOPE, access_type: 'offline', prompt: 'consent', state }).toString();
    return { url: url.toString() };
  }

  saveZoho(body: unknown) {
    const input = parse(ZohoBody, body);
    return this.db.tenant(async (tx) => {
      const link = await this.svc.link(tx, 'zoho');
      if (!link || link.status === 'disconnected') throw new BadRequestException({ code: 'NOT_CONNECTED', message: 'Connect Zoho Books first' });
      const prev = (link.settings ?? {}) as ZohoSettings;
      const org = input.organizationId ? prev.organizations?.find((o) => o.id === input.organizationId) : prev.organizations?.find((o) => o.id === prev.organizationId);
      if (input.organizationId && !org) throw new BadRequestException({ code: 'BAD_ORG', message: 'That organization is not in this Zoho account' });
      if (prev.organizationId && org && org.id !== prev.organizationId && (await tx.accountingRecord.count({ where: { provider: 'zoho' } }))) throw new BadRequestException({ code: 'ORG_LOCKED', message: 'Records were already sent to another Zoho organization; it cannot be changed' });
      const settings: ZohoSettings = { ...prev, organizationId: org?.id, orgName: org?.name, mapping: input.mapping as ZohoSettings['mapping'] };
      await tx.accountingLink.update({ where: { id: link.id }, data: { settings: settings as Prisma.InputJsonValue, syncFrom: ist(input.syncFrom), autoSync: input.autoSync } });
      await this.db.audit(tx, { entity: 'accounting_link', entityId: link.id, action: 'accounting.zoho_saved', newValue: { organization: org?.name, syncFrom: input.syncFrom, autoSync: input.autoSync } });
      return { ok: true };
    });
  }

  async zohoTaxes() {
    const taxes = await this.svc.zohoTaxes();
    return { taxes, guess: guessZohoTaxes(taxes) };
  }

  syncZoho() { return this.svc.zohoSync('manual', auth().userId); }

  async disconnectZoho() { await this.svc.zohoDisconnect(); return { ok: true }; }

  // ── Log ──
  runs(provider?: string) {
    return this.db.tenant(async (tx) => {
      const rows = await tx.accountingSyncRun.findMany({ where: provider ? { provider } : {}, orderBy: { startedAt: 'desc' }, take: 50 });
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.byUserId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
      const name = new Map(users.map((u) => [u.id, u.name]));
      return rows.map((r) => ({ ...r, by: r.byUserId ? name.get(r.byUserId) ?? null : null }));
    });
  }

  /** Items that did not go through, with a readable reference. They are tried again on the next sync. */
  records(provider: string, state = 'failed') {
    return this.db.tenant(async (tx) => {
      const rows = await tx.accountingRecord.findMany({ where: { provider, state }, orderBy: { updatedAt: 'desc' }, take: 200 });
      const ids = (e: string) => rows.filter((r) => r.entity === e).map((r) => r.entityId);
      const [inv, pay, cust, exp, notes] = await Promise.all([
        tx.invoice.findMany({ where: { id: { in: ids('invoice') } }, select: { id: true, number: true, customerName: true } }),
        tx.payment.findMany({ where: { id: { in: ids('payment') } }, select: { id: true, receiptNumber: true, amountPaise: true } }),
        tx.customer.findMany({ where: { id: { in: ids('customer') } }, select: { id: true, code: true, name: true } }),
        tx.expense.findMany({ where: { id: { in: ids('expense') } }, select: { id: true, description: true } }),
        tx.creditNote.findMany({ where: { id: { in: [...ids('credit_note'), ...ids('refund')] } }, select: { id: true, number: true } }),
      ]);
      const label = new Map<string, string>([
        ...inv.map((i) => [i.id, `${i.number} · ${i.customerName}`] as [string, string]), ...pay.map((p) => [p.id, `${p.receiptNumber ?? 'Payment'} · ₹${(p.amountPaise / 100).toLocaleString('en-IN')}`] as [string, string]),
        ...cust.map((c) => [c.id, `${c.code} · ${c.name}`] as [string, string]), ...exp.map((e) => [e.id, e.description] as [string, string]), ...notes.map((c) => [c.id, c.number] as [string, string]),
      ]);
      return rows.map((r) => ({ id: r.id, entity: r.entity, entityId: r.entityId, label: label.get(r.entityId) ?? r.entityId, error: r.error, updatedAt: r.updatedAt }));
    });
  }
}

/** Routes of AccountingController (Express). */
export const AccountingRoutes = controller({ prefix: 'api/v1/accounting', feature: 'svc.accounting', create: (get) => new AccountingController(get(DbService), get(AccountingService), get(JwtService)) }, (r, c) => {
  r.get('', { perm: PERM, minScope: 'ORGANIZATION' }, () => c.overview());
  r.put('tally', { perm: PERM, minScope: 'ORGANIZATION' }, (req) => c.saveTally(req.body));
  r.post('tally/test', { perm: PERM, minScope: 'ORGANIZATION', status: 200 }, () => c.testTally());
  r.post('tally/push', { perm: PERM, minScope: 'ORGANIZATION', status: 200 }, () => c.pushTally());
  r.get('tally/export', { perm: PERM, minScope: 'ORGANIZATION' }, (req, res) => c.exportTally(query(req, 'part'), query(req, 'from'), query(req, 'to'), query(req, 'fixed'), res));
  r.post('zoho/start', { perm: PERM, minScope: 'ORGANIZATION', status: 200 }, (req, res) => c.startZoho(req.body, res));
  r.put('zoho', { perm: PERM, minScope: 'ORGANIZATION' }, (req) => c.saveZoho(req.body));
  r.get('zoho/taxes', { perm: PERM, minScope: 'ORGANIZATION' }, () => c.zohoTaxes());
  r.post('zoho/sync', { perm: PERM, minScope: 'ORGANIZATION', status: 200 }, () => c.syncZoho());
  r.post('zoho/disconnect', { perm: PERM, minScope: 'ORGANIZATION', status: 200 }, () => c.disconnectZoho());
  r.get('runs', { perm: PERM, minScope: 'ORGANIZATION' }, (req) => c.runs(query(req, 'provider')));
  r.get('records', { perm: PERM, minScope: 'ORGANIZATION' }, (req) => c.records(query(req, 'provider'), query(req, 'state')));
});
