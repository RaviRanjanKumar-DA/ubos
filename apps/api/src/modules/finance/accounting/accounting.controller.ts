import { BadRequestException, Body, Controller, Get, HttpCode, Post, Put, Query, Res } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Response } from 'express';
import { z } from 'zod';
import { DEFAULT_TALLY_MAPPING, DEFAULT_ZOHO_MAPPING, GST_RATES_BP, guessZohoTaxes, PAYMENT_MODES } from '@ubos/shared';
import type { Prisma } from '@ubos/database';
import { DbService } from '../../../common/db.service';
import { RequireFeature, RequirePermission } from '../../../common/auth.guard';
import { auth, tenantId } from '../../../common/context';
import { parse } from '../../../common/errors';
import { startState } from '../../connected/connected.controller';
import { AccountingService, checkTallyUrl, fyStart, tallyMapping, ZOHO_DCS, ZOHO_SCOPE, zohoAccounts, zohoCallback, zohoConfigured, zohoMapping, type TallySettings, type ZohoSettings } from './accounting.service';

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
    salesType: Ledger, receiptType: Ledger, paymentType: Ledger, modeLedgers: modes(Ledger),
    expenseLedgers: z.record(z.string().uuid(), z.string().trim().max(200)).default({}), includeExpenses: z.boolean(),
  }),
});
const TaxPair = z.object({ intra: z.string().trim().max(40).optional(), inter: z.string().trim().max(40).optional() });
const ZohoBody = z.object({
  organizationId: z.string().trim().max(40).optional(), syncFrom: Day, autoSync: z.boolean(),
  mapping: z.object({ taxes: z.record(z.enum(GST_RATES_BP.filter((r) => r > 0).map(String) as [string, ...string[]]), TaxPair).default({}), modes: modes(z.string().trim().min(1).max(60)), depositAccountId: z.string().trim().max(40).default(''), pullPayments: z.boolean() }),
});

@Controller('api/v1/accounting')
@RequireFeature('module.finance')
export class AccountingController {
  constructor(private db: DbService, private svc: AccountingService, private jwt: JwtService) {}

  @Get()
  @RequirePermission(PERM, 'ORGANIZATION')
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
  @Put('tally')
  @RequirePermission(PERM, 'ORGANIZATION')
  async saveTally(@Body() body: unknown) {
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

  @Post('tally/test')
  @HttpCode(200)
  @RequirePermission(PERM, 'ORGANIZATION')
  testTally() { return this.svc.tallyTest(auth().userId); }

  @Post('tally/push')
  @HttpCode(200)
  @RequirePermission(PERM, 'ORGANIZATION')
  pushTally() { return this.svc.tallyPush('manual', auth().userId); }

  @Get('tally/export')
  @RequirePermission(PERM, 'ORGANIZATION')
  async exportTally(@Query('part') part: string, @Query('from') from: string, @Query('to') to: string, @Query('fixed') fixed: string, @Res({ passthrough: true }) res: Response) {
    if (part !== 'masters' && part !== 'vouchers') throw new BadRequestException({ code: 'BAD_PART', message: 'part is masters or vouchers' });
    const f = parse(Day, from), t = parse(Day, to);
    if (f > t) throw new BadRequestException({ code: 'BAD_RANGE', message: 'The start date is after the end date' });
    const xml = await this.svc.tallyExport(part, ist(f), ist(t, true), fixed === '1', auth().userId);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tally-${part}-${f}-to-${t}.xml"`);
    return xml;
  }

  // ── Zoho Books ──
  @Post('zoho/start')
  @HttpCode(200)
  @RequirePermission(PERM, 'ORGANIZATION')
  async startZoho(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { dc } = parse(z.object({ dc: z.string().refine((d) => !!ZOHO_DCS[d], 'Choose a data centre') }), body);
    if (!zohoConfigured()) throw new BadRequestException({ code: 'PROVIDER_NOT_CONFIGURED', message: 'Zoho Books has not been set up on the server yet (ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET)' });
    const state = await startState(this.jwt, res, 'zoho', dc);
    const url = new URL(`${zohoAccounts(dc)}/oauth/v2/auth`);
    url.search = new URLSearchParams({ client_id: process.env.ZOHO_CLIENT_ID!, redirect_uri: zohoCallback(), response_type: 'code', scope: ZOHO_SCOPE, access_type: 'offline', prompt: 'consent', state }).toString();
    return { url: url.toString() };
  }

  @Put('zoho')
  @RequirePermission(PERM, 'ORGANIZATION')
  saveZoho(@Body() body: unknown) {
    const input = parse(ZohoBody, body);
    return this.db.tenant(async (tx) => {
      const link = await this.svc.link(tx, 'zoho');
      if (!link || link.status === 'disconnected') throw new BadRequestException({ code: 'NOT_CONNECTED', message: 'Connect Zoho Books first' });
      const prev = (link.settings ?? {}) as ZohoSettings;
      const org = input.organizationId ? prev.organizations?.find((o) => o.id === input.organizationId) : prev.organizations?.find((o) => o.id === prev.organizationId);
      if (input.organizationId && !org) throw new BadRequestException({ code: 'BAD_ORG', message: 'That organization is not in this Zoho account' });
      if (prev.organizationId && org && org.id !== prev.organizationId && (await tx.accountingRecord.count({ where: { provider: 'zoho' } }))) throw new BadRequestException({ code: 'ORG_LOCKED', message: 'Records were already sent to another Zoho organization; it cannot be changed' });
      const settings: ZohoSettings = { ...prev, organizationId: org?.id, orgName: org?.name, mapping: input.mapping };
      await tx.accountingLink.update({ where: { id: link.id }, data: { settings: settings as Prisma.InputJsonValue, syncFrom: ist(input.syncFrom), autoSync: input.autoSync } });
      await this.db.audit(tx, { entity: 'accounting_link', entityId: link.id, action: 'accounting.zoho_saved', newValue: { organization: org?.name, syncFrom: input.syncFrom, autoSync: input.autoSync } });
      return { ok: true };
    });
  }

  @Get('zoho/taxes')
  @RequirePermission(PERM, 'ORGANIZATION')
  async zohoTaxes() {
    const taxes = await this.svc.zohoTaxes();
    return { taxes, guess: guessZohoTaxes(taxes) };
  }

  @Post('zoho/sync')
  @HttpCode(200)
  @RequirePermission(PERM, 'ORGANIZATION')
  syncZoho() { return this.svc.zohoSync('manual', auth().userId); }

  @Post('zoho/disconnect')
  @HttpCode(200)
  @RequirePermission(PERM, 'ORGANIZATION')
  async disconnectZoho() { await this.svc.zohoDisconnect(); return { ok: true }; }

  // ── Log ──
  @Get('runs')
  @RequirePermission(PERM, 'ORGANIZATION')
  runs(@Query('provider') provider?: string) {
    return this.db.tenant(async (tx) => {
      const rows = await tx.accountingSyncRun.findMany({ where: provider ? { provider } : {}, orderBy: { startedAt: 'desc' }, take: 50 });
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.byUserId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
      const name = new Map(users.map((u) => [u.id, u.name]));
      return rows.map((r) => ({ ...r, by: r.byUserId ? name.get(r.byUserId) ?? null : null }));
    });
  }

  /** Items that did not go through, with a readable reference. They are tried again on the next sync. */
  @Get('records')
  @RequirePermission(PERM, 'ORGANIZATION')
  records(@Query('provider') provider: string, @Query('state') state = 'failed') {
    return this.db.tenant(async (tx) => {
      const rows = await tx.accountingRecord.findMany({ where: { provider, state }, orderBy: { updatedAt: 'desc' }, take: 200 });
      const ids = (e: string) => rows.filter((r) => r.entity === e).map((r) => r.entityId);
      const [inv, pay, cust, exp] = await Promise.all([
        tx.invoice.findMany({ where: { id: { in: ids('invoice') } }, select: { id: true, number: true, customerName: true } }),
        tx.payment.findMany({ where: { id: { in: ids('payment') } }, select: { id: true, receiptNumber: true, amountPaise: true } }),
        tx.customer.findMany({ where: { id: { in: ids('customer') } }, select: { id: true, code: true, name: true } }),
        tx.expense.findMany({ where: { id: { in: ids('expense') } }, select: { id: true, description: true } }),
      ]);
      const label = new Map<string, string>([
        ...inv.map((i) => [i.id, `${i.number} · ${i.customerName}`] as [string, string]), ...pay.map((p) => [p.id, `${p.receiptNumber ?? 'Payment'} · ₹${(p.amountPaise / 100).toLocaleString('en-IN')}`] as [string, string]),
        ...cust.map((c) => [c.id, `${c.code} · ${c.name}`] as [string, string]), ...exp.map((e) => [e.id, e.description] as [string, string]),
      ]);
      return rows.map((r) => ({ id: r.id, entity: r.entity, entityId: r.entityId, label: label.get(r.entityId) ?? r.entityId, error: r.error, updatedAt: r.updatedAt }));
    });
  }
}
