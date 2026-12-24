import { BadRequestException } from '../../../http/exceptions';
import { Logger } from '../../../common/logger';
import { isDevMode } from '../../../common/env';
import { isPrivateAddress } from '../../../common/ssrf';
import { createHash } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import {
  CREDIT_REASONS, DEFAULT_TALLY_MAPPING, DEFAULT_ZOHO_MAPPING, financialYear, isoDay, modeFromZoho, parseTallyResponse, tallyMastersXml, tallyVouchersXml, ZOHO_STATE,
  type AccountingProvider, type CreditReason, type TallyExpense, type TallyInvoice, type TallyMapping, type TallyParty, type TallyReceipt, type ZohoMapping,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../../common/db.service';
import { decrypt, encrypt } from '../../../auth/crypto';
import { tenantId } from '../../../common/context';
import { recordInvoicePayment } from '../invoice-payments';

/** Addresses of Zoho. CONNECT_STANDIN_URL points them at a local stand-in for tests; ignored in production. */
const standin = () => (!isDevMode() ? undefined : process.env.CONNECT_STANDIN_URL?.replace(/\/$/, ''));
export const ZOHO_DCS: Record<string, string> = { in: 'https://accounts.zoho.in', com: 'https://accounts.zoho.com', eu: 'https://accounts.zoho.eu', 'com.au': 'https://accounts.zoho.com.au', jp: 'https://accounts.zoho.jp', ca: 'https://accounts.zohocloud.ca', sa: 'https://accounts.zoho.sa' };
export const zohoAccounts = (dc: string) => standin() ? `${standin()}/zoho/accounts` : ZOHO_DCS[dc];
export const zohoConfigured = () => !!process.env.ZOHO_CLIENT_ID && !!process.env.ZOHO_CLIENT_SECRET;
export const ZOHO_SCOPE = 'ZohoBooks.contacts.ALL,ZohoBooks.invoices.ALL,ZohoBooks.customerpayments.ALL,ZohoBooks.settings.READ';
const validApiDomain = (d: string) => (standin() ? d.startsWith(standin()!) : /^https:\/\/www\.zohoapis\.(in|com|eu|com\.au|jp|ca|sa)$/.test(d));

interface ZohoSecret { access: string; refresh: string; expiresAt: number; accountsUrl: string; apiDomain: string }
export interface ZohoSettings { organizationId?: string; orgName?: string; organizations?: { id: string; name: string }[]; mapping?: Partial<ZohoMapping> }
export interface TallySettings { url?: string; mapping?: Partial<TallyMapping> }
type Counts = Record<string, number>;
interface RunError { entity: string; ref: string; message: string }

const money = (p: number) => Math.round(p) / 100;
const fp = (...v: unknown[]) => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 20);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);
export const fyStart = (d = new Date()) => new Date(`20${financialYear(d).slice(0, 2)}-04-01T00:00:00+05:30`);
export const tallyMapping = (s: TallySettings): TallyMapping => ({ ...DEFAULT_TALLY_MAPPING, ...(s.mapping ?? {}), modeLedgers: { ...DEFAULT_TALLY_MAPPING.modeLedgers, ...(s.mapping?.modeLedgers ?? {}) }, expenseLedgers: { ...(s.mapping?.expenseLedgers ?? {}) } });
export const zohoMapping = (s: ZohoSettings): ZohoMapping => ({ ...DEFAULT_ZOHO_MAPPING, ...(s.mapping ?? {}), modes: { ...DEFAULT_ZOHO_MAPPING.modes, ...(s.mapping?.modes ?? {}) }, taxes: { ...(s.mapping?.taxes ?? {}) } });
const partyLedger = (m: TallyMapping, c: { name: string; code: string }) => (m.partyName === 'name' ? c.name : `${c.name} (${c.code})`).slice(0, 200);

/** A Tally address must be http(s). On a hosted server it may not point inside the server's own network unless the owner allows it. */
export async function checkTallyUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BadRequestException({ code: 'BAD_URL', message: 'Enter an address like http://192.168.1.20:9000' }); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new BadRequestException({ code: 'BAD_URL', message: 'The address must start with http:// or https://' });
  if (!isDevMode() && process.env.ACCOUNTING_ALLOW_PRIVATE_TALLY !== 'true') {
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
    if (!ips.length || ips.some(isPrivateAddress)) throw new BadRequestException({ code: 'PRIVATE_URL', message: 'This server cannot reach a private address. Download the XML and import it in Tally instead.' });
  }
  return u.toString().replace(/\/$/, '');
}

export class AccountingService {
  private readonly log = new Logger('Accounting');
  private busy = new Set<string>();
  constructor(private db: DbService) {}

  link(tx: Tx, provider: AccountingProvider) { return tx.accountingLink.findUnique({ where: { tenantId_provider: { tenantId: tenantId(), provider } } }); }

  // ── Sync log ──
  private startRun(provider: AccountingProvider, kind: string, trigger: string, userId: string | null, from?: Date | null, to?: Date | null) {
    return this.db.tenant((tx) => tx.accountingSyncRun.create({ data: { tenantId: tenantId(), provider, kind, trigger, byUserId: userId, fromDate: from ?? null, toDate: to ?? null } }));
  }
  private async finishRun(id: string, counts: Counts, errors: RunError[], fatal?: string) {
    const done = Object.entries(counts).filter(([k]) => !['failed', 'waiting', 'mismatched'].includes(k)).reduce((s, [, v]) => s + v, 0);
    const status = fatal ? 'failed' : !errors.length ? 'ok' : done ? 'partial' : 'failed';
    const list = fatal ? [{ entity: 'connection', ref: '', message: fatal }, ...errors] : errors;
    return this.db.tenant((tx) => tx.accountingSyncRun.update({ where: { id }, data: { status, counts, errors: list.slice(0, 50) as unknown as Prisma.InputJsonValue, finishedAt: new Date() } }));
  }
  private mark(tx: Tx, provider: AccountingProvider, entity: string, entityId: string, data: { externalId?: string | null; state: string; fingerprint?: string | null; error?: string | null }) {
    const key = { tenantId_provider_entity_entityId: { tenantId: tenantId(), provider, entity, entityId } };
    const row = { ...data, syncedAt: data.state === 'failed' ? undefined : new Date() };
    return tx.accountingRecord.upsert({ where: key, create: { tenantId: tenantId(), provider, entity, entityId, ...row }, update: row });
  }
  private async records(tx: Tx, provider: AccountingProvider, entity: string, ids: string[]) {
    if (!ids.length) return new Map<string, { externalId: string | null; state: string; fingerprint: string | null }>();
    const rows = await tx.accountingRecord.findMany({ where: { provider, entity, entityId: { in: ids } } });
    return new Map(rows.map((r) => [r.entityId, r]));
  }
  private once<T>(key: string, fn: () => Promise<T>) {
    const k = `${tenantId()}:${key}`;
    if (this.busy.has(k)) throw new BadRequestException({ code: 'SYNC_RUNNING', message: 'A sync is already running. Try again in a minute.' });
    this.busy.add(k);
    return fn().finally(() => this.busy.delete(k));
  }

  // ── Tally ──
  /** Everything in the period, for a file the user imports in Tally (Gateway → Import). */
  async tallyExport(part: 'masters' | 'vouchers', from: Date, to: Date, fixed: boolean, userId: string) {
    const run = await this.startRun('tally', 'export', 'manual', userId, from, to);
    const data = await this.db.tenant(async (tx) => {
      const link = await this.link(tx, 'tally');
      const m = tallyMapping((link?.settings ?? {}) as TallySettings);
      const src = await this.tallySource(tx, m, { from, to, incremental: false });
      return part === 'masters'
        ? { xml: tallyMastersXml(m, src.parties, { fixed, expenseLedgers: src.expenseLedgerNames }), n: src.parties.length }
        : { xml: tallyVouchersXml(m, src), n: src.invoices.length + src.creditNotes.length + src.receipts.length + src.refunds.length + src.expenses.length };
    });
    await this.finishRun(run.id, { [part]: data.n }, []);
    return data.xml;
  }

  /** Invoices, receipts and expenses as Tally entries. Incremental: only what is not in Tally yet, plus cancellations of what is. */
  private async tallySource(tx: Tx, m: TallyMapping, o: { from: Date; to?: Date; incremental: boolean; cap?: number }) {
    const range = { gte: o.from, ...(o.to ? { lte: o.to } : {}) };
    const take = o.cap ?? 2000;
    const invs = await tx.invoice.findMany({ where: { status: o.incremental ? { in: ['issued', 'cancelled'] } : 'issued', issuedAt: range }, orderBy: { issuedAt: 'asc' }, take });
    const pays = await tx.payment.findMany({ where: { receivedAt: range, ...(o.incremental ? {} : { isVoided: false }) }, orderBy: { receivedAt: 'asc' }, take });
    const exps = m.includeExpenses ? await tx.expense.findMany({ where: { spentAt: range, ...(o.incremental ? {} : { isVoided: false }) }, include: { category: true }, orderBy: { spentAt: 'asc' }, take }) : [];
    const recI = o.incremental ? await this.records(tx, 'tally', 'invoice', invs.map((i) => i.id)) : new Map();
    const recP = o.incremental ? await this.records(tx, 'tally', 'payment', pays.map((p) => p.id)) : new Map();
    const recE = o.incremental ? await this.records(tx, 'tally', 'expense', exps.map((e) => e.id)) : new Map();
    const want = <T extends { id: string }>(rows: T[], rec: Map<string, { state: string }>, off: (r: T) => boolean) => rows.flatMap((r) => {
      if (!o.incremental) return [{ r, cancel: false }];
      const s = rec.get(r.id)?.state;
      if (off(r)) return s === 'synced' ? [{ r, cancel: true }] : [];
      return s === 'synced' || s === 'cancelled' ? [] : [{ r, cancel: false }];
    });
    const wi = want(invs, recI, (i) => i.status === 'cancelled');
    const wp = want(pays, recP, (p) => p.isVoided);
    const we = want(exps, recE, (e) => e.isVoided);
    const notes = await tx.creditNote.findMany({ where: { ...(o.incremental ? {} : { status: 'issued' }), issuedAt: range }, include: { invoice: true }, orderBy: { issuedAt: 'asc' }, take });
    const paidBack = await tx.creditNote.findMany({ where: { refundedAt: range, ...(o.incremental ? {} : { status: 'issued' }) }, include: { invoice: true }, orderBy: { refundedAt: 'asc' }, take });
    const wc = want(notes, o.incremental ? await this.records(tx, 'tally', 'credit_note', notes.map((c) => c.id)) : new Map(), (c) => c.status === 'cancelled');
    const wr = want(paidBack, o.incremental ? await this.records(tx, 'tally', 'refund', paidBack.map((c) => c.id)) : new Map(), () => false);
    const customers = await tx.customer.findMany({ where: { id: { in: [...new Set([...wc.map((x) => x.r.invoice.customerId), ...wr.map((x) => x.r.invoice.customerId), ...wi.map((x) => x.r.customerId), ...wp.map((x) => x.r.customerId)])] } } });
    const cust = new Map(customers.map((c) => [c.id, c]));
    const ledgerOf = (id: string) => { const c = cust.get(id); return c ? partyLedger(m, c) : 'Unknown customer'; };
    const invNo = new Map((await tx.invoice.findMany({ where: { id: { in: wp.map((x) => x.r.invoiceId).filter((x): x is string => !!x) } }, select: { id: true, number: true } })).map((i) => [i.id, i.number]));
    const parties: TallyParty[] = customers.map((c) => ({ ledger: partyLedger(m, c), gstin: c.gstin, stateCode: c.stateCode ?? c.gstin?.slice(0, 2) ?? null, address: c.billingAddress, email: c.email, mobile: c.mobile }));
    const invoices: (TallyInvoice & { id: string })[] = wi.map(({ r: i, cancel }) => ({ id: i.id, remoteId: `ubos-inv-${i.id}`, number: i.number!, date: i.issuedAt!, party: ledgerOf(i.customerId), gstin: i.customerGstin, placeOfSupply: i.placeOfSupply, taxable: i.taxablePaise, cgst: i.cgstPaise, sgst: i.sgstPaise, igst: i.igstPaise, roundOff: i.roundOffPaise, total: i.totalPaise, narration: i.notes, cancel }));
    const receipts: (TallyReceipt & { id: string })[] = wp.map(({ r: p, cancel }) => ({ id: p.id, remoteId: `ubos-pay-${p.id}`, number: p.receiptNumber ?? `PAY-${p.id.slice(0, 8)}`, date: p.receivedAt, party: ledgerOf(p.customerId), amount: p.amountPaise, mode: p.mode, againstInvoice: p.invoiceId ? invNo.get(p.invoiceId) ?? null : null, narration: [p.reference, p.note].filter(Boolean).join(' · ') || null, cancel }));
    const creditNotes: (TallyInvoice & { id: string })[] = wc.map(({ r: c, cancel }) => ({ id: c.id, remoteId: `ubos-crn-${c.id}`, number: c.number, date: c.issuedAt, party: ledgerOf(c.invoice.customerId), gstin: c.invoice.customerGstin, placeOfSupply: c.invoice.placeOfSupply, taxable: c.taxablePaise, cgst: c.cgstPaise, sgst: c.sgstPaise, igst: c.igstPaise, roundOff: c.roundOffPaise, total: c.totalPaise, against: c.invoice.number, narration: [CREDIT_REASONS[c.reason as CreditReason], c.note].filter(Boolean).join(' · '), cancel }));
    const refunds: (TallyReceipt & { id: string })[] = wr.map(({ r: c }) => ({ id: c.id, remoteId: `ubos-ref-${c.id}`, number: `REF-${c.number}`, date: c.refundedAt!, party: ledgerOf(c.invoice.customerId), amount: c.refundPaise, mode: c.refundMode ?? 'bank', againstInvoice: c.invoice.number, narration: [`Refund on ${c.number}`, c.refundReference].filter(Boolean).join(' · ') }));
    const expLedger = (e: (typeof exps)[number]) => m.expenseLedgers[e.categoryId] || e.category.name;
    const expenses: (TallyExpense & { id: string })[] = we.map(({ r: e, cancel }) => ({ id: e.id, remoteId: `ubos-exp-${e.id}`, number: `EXP-${e.id.slice(0, 8)}`, date: e.spentAt, ledger: expLedger(e), amount: e.amountPaise, gst: e.gstPaise, mode: e.mode, narration: [e.description, e.vendor].filter(Boolean).join(' · '), cancel }));
    return { parties, invoices, creditNotes, receipts, refunds, expenses, expenseLedgerNames: [...new Set(we.map(({ r }) => expLedger(r)))] };
  }

  private async tallyPost(url: string, body: string) {
    const res = await fetch(url, { method: 'POST', body, redirect: 'manual', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    if (!res.ok) throw new Error(`Tally answered HTTP ${res.status}`);
    return parseTallyResponse(text);
  }

  async tallyTest(userId: string) {
    const url = await this.db.tenant(async (tx) => ((await this.link(tx, 'tally'))?.settings as TallySettings | undefined)?.url);
    if (!url) throw new BadRequestException({ code: 'NOT_SET_UP', message: 'Save the Tally address first' });
    const run = await this.startRun('tally', 'test', 'manual', userId);
    try {
      const res = await fetch(await checkTallyUrl(url), { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      const text = (await res.text()).slice(0, 200);
      if (!res.ok) throw new Error(`Tally answered HTTP ${res.status}`);
      await this.finishRun(run.id, { reached: 1 }, []);
      return { ok: true, message: text.replace(/<[^>]+>/g, ' ').trim() || 'Tally answered' };
    } catch (e) {
      const message = e instanceof Error && e.name === 'TimeoutError' ? 'Tally did not answer. Is Tally open with the HTTP port on (F1 → Settings → Connectivity)?' : errMsg(e);
      await this.finishRun(run.id, {}, [], message);
      return { ok: false, message };
    }
  }

  /** Sends what is new to Tally over its HTTP port: ledgers first, then vouchers. A batch with errors is resent one voucher at a time to find the bad ones. */
  tallyPush(trigger: 'manual' | 'auto', userId: string | null) {
    return this.once('tally', async () => {
      const prep = await this.db.tenant(async (tx) => {
        const link = await this.link(tx, 'tally');
        const s = (link?.settings ?? {}) as TallySettings;
        if (!link || !s.url) throw new BadRequestException({ code: 'NOT_SET_UP', message: 'Save the Tally address first' });
        const m = tallyMapping(s);
        return { m, url: s.url, from: link.syncFrom ?? fyStart(), src: await this.tallySource(tx, m, { from: link.syncFrom ?? fyStart(), incremental: true, cap: 300 }) };
      });
      const run = await this.startRun('tally', 'push', trigger, userId, prep.from);
      const counts: Counts = { invoices: 0, creditNotes: 0, receipts: 0, refunds: 0, expenses: 0, cancelled: 0, failed: 0 };
      const errors: RunError[] = [];
      try {
        const url = await checkTallyUrl(prep.url);
        const { m, src } = prep;
        if (src.parties.length) {
          const r = await this.tallyPost(url, tallyMastersXml(m, src.parties));
          if (r.errors) errors.push(...(r.lineErrors.length ? r.lineErrors : ['Some ledgers were not accepted']).map((message) => ({ entity: 'ledger', ref: '', message })));
          counts.ledgers = r.created + r.altered;
        }
        const items = [
          ...src.invoices.map((v) => ({ entity: 'invoice', kind: 'invoices', id: v.id, ref: v.number, cancel: !!v.cancel, xml: () => tallyVouchersXml(m, { invoices: [v] }) })),
          ...src.creditNotes.map((v) => ({ entity: 'credit_note', kind: 'creditNotes', id: v.id, ref: v.number, cancel: !!v.cancel, xml: () => tallyVouchersXml(m, { creditNotes: [v] }) })),
          ...src.refunds.map((v) => ({ entity: 'refund', kind: 'refunds', id: v.id, ref: v.number, cancel: false, xml: () => tallyVouchersXml(m, { refunds: [v] }) })),
          ...src.receipts.map((v) => ({ entity: 'payment', kind: 'receipts', id: v.id, ref: v.number, cancel: !!v.cancel, xml: () => tallyVouchersXml(m, { receipts: [v] }) })),
          ...src.expenses.map((v) => ({ entity: 'expense', kind: 'expenses', id: v.id, ref: v.number, cancel: !!v.cancel, xml: () => tallyVouchersXml(m, { expenses: [v] }) })),
        ];
        const ok = async (it: (typeof items)[number]) => {
          await this.db.tenant((tx) => this.mark(tx, 'tally', it.entity, it.id, { externalId: `ubos-${{ invoice: 'inv', payment: 'pay', credit_note: 'crn', refund: 'ref' }[it.entity] ?? 'exp'}-${it.id}`, state: it.cancel ? 'cancelled' : 'synced', error: null }));
          counts[it.cancel ? 'cancelled' : it.kind]++;
        };
        if (items.length) {
          const batch = await this.tallyPost(url, tallyVouchersXml(m, src));
          if (!batch.errors) for (const it of items) await ok(it);
          else for (const it of items) {
            const r = await this.tallyPost(url, it.xml());
            if (!r.errors) await ok(it);
            else {
              const message = r.lineErrors.join(' ') || 'Tally did not accept this entry';
              counts.failed++; errors.push({ entity: it.entity, ref: it.ref, message });
              await this.db.tenant((tx) => this.mark(tx, 'tally', it.entity, it.id, { state: 'failed', error: message }));
            }
          }
        }
        await this.db.tenant((tx) => tx.accountingLink.update({ where: { tenantId_provider: { tenantId: tenantId(), provider: 'tally' } }, data: { lastSyncAt: new Date(), lastError: errors[0]?.message ?? null } }));
        return this.finishRun(run.id, counts, errors);
      } catch (e) {
        const message = e instanceof Error && e.name === 'TimeoutError' ? 'Tally did not answer in time' : e instanceof BadRequestException ? (e.getResponse() as { message: string }).message : errMsg(e);
        await this.db.tenant((tx) => tx.accountingLink.update({ where: { tenantId_provider: { tenantId: tenantId(), provider: 'tally' } }, data: { lastError: message } }));
        return this.finishRun(run.id, counts, errors, message);
      }
    });
  }

  // ── Zoho Books ──
  /** Callback: code → tokens → organizations. One organization is picked at once; with more, the admin chooses. */
  async connectZoho(code: string, dc: string, userId: string) {
    const accountsUrl = zohoAccounts(dc);
    if (!accountsUrl) return 'FAILED';
    const res = await fetch(`${accountsUrl}/oauth/v2/token`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: process.env.ZOHO_CLIENT_ID!, client_secret: process.env.ZOHO_CLIENT_SECRET!, redirect_uri: zohoCallback(), grant_type: 'authorization_code' }) });
    const t = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; api_domain?: string; error?: string };
    if (!res.ok || !t.access_token || !t.refresh_token || !t.api_domain || !validApiDomain(t.api_domain)) return 'FAILED';
    const secret: ZohoSecret = { access: t.access_token, refresh: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000, accountsUrl, apiDomain: t.api_domain };
    const orgs = await this.zohoFetch<{ organizations?: { organization_id: string; name: string }[] }>(secret, 'GET', '/organizations', undefined, null);
    const organizations = (orgs.organizations ?? []).map((o) => ({ id: String(o.organization_id), name: o.name }));
    if (!organizations.length) return 'ZOHO_NO_ORG';
    await this.db.tenant(async (tx) => {
      const before = await this.link(tx, 'zoho');
      const prev = (before?.settings ?? {}) as ZohoSettings;
      const keep = organizations.find((o) => o.id === prev.organizationId) ?? (organizations.length === 1 ? organizations[0] : undefined);
      const settings: ZohoSettings = { ...prev, organizations, organizationId: keep?.id, orgName: keep?.name };
      const data = { status: 'active', configEncrypted: encrypt(JSON.stringify(secret)), settings: settings as Prisma.InputJsonValue, connectedById: userId, connectedAt: new Date(), lastError: null };
      const row = await tx.accountingLink.upsert({ where: { tenantId_provider: { tenantId: tenantId(), provider: 'zoho' } }, create: { tenantId: tenantId(), provider: 'zoho', syncFrom: fyStart(), ...data }, update: data });
      await this.db.audit(tx, { entity: 'accounting_link', entityId: row.id, action: 'accounting.zoho_connected', newValue: { organizations: organizations.map((o) => o.name) } });
    });
    return 'ZOHO_OK';
  }

  private async zohoToken(linkId: string, s: ZohoSecret) {
    if (s.expiresAt - 60_000 > Date.now()) return s;
    const res = await fetch(`${s.accountsUrl}/oauth/v2/token`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ refresh_token: s.refresh, client_id: process.env.ZOHO_CLIENT_ID ?? '', client_secret: process.env.ZOHO_CLIENT_SECRET ?? '', grant_type: 'refresh_token' }) });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !j.access_token) throw new Error(j.error === 'invalid_code' || j.error === 'invalid_client' ? 'Zoho permission was removed. Connect Zoho Books again.' : `Zoho token refresh failed (${j.error ?? res.status})`);
    const next = { ...s, access: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
    await this.db.tenant((tx) => tx.accountingLink.update({ where: { id: linkId }, data: { configEncrypted: encrypt(JSON.stringify(next)) } }));
    return next;
  }

  private async zohoFetch<T>(s: ZohoSecret, method: string, path: string, body: unknown, orgId: string | null, query: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${s.apiDomain}/books/v3${path}`);
    for (const [k, v] of Object.entries({ ...(orgId ? { organization_id: orgId } : {}), ...query })) url.searchParams.set(k, v);
    const res = await fetch(url, { method, signal: AbortSignal.timeout(20_000), headers: { Authorization: `Zoho-oauthtoken ${s.access}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = (await res.json().catch(() => ({}))) as T & { code?: number; message?: string };
    if (res.status === 429) throw new Error('Zoho rate limit reached; the rest goes in the next sync');
    if (!res.ok || (j.code !== undefined && j.code !== 0)) throw new Error(`Zoho: ${j.message ?? `HTTP ${res.status}`}`);
    return j;
  }

  private async zohoClient() {
    const link = await this.db.tenant((tx) => this.link(tx, 'zoho'));
    if (!link || link.status === 'disconnected' || !link.configEncrypted) throw new BadRequestException({ code: 'NOT_CONNECTED', message: 'Connect Zoho Books first' });
    const s = (link.settings ?? {}) as ZohoSettings;
    if (!s.organizationId) throw new BadRequestException({ code: 'NO_ORGANIZATION', message: 'Choose the Zoho Books organization first' });
    let secret = JSON.parse(decrypt(link.configEncrypted)) as ZohoSecret;
    const call = async <T>(method: string, path: string, body?: unknown, query?: Record<string, string>) => {
      secret = await this.zohoToken(link.id, secret);
      return this.zohoFetch<T>(secret, method, path, body, s.organizationId!, query);
    };
    return { link, settings: s, mapping: zohoMapping(s), call };
  }

  async zohoTaxes() {
    const { call } = await this.zohoClient();
    const r = await call<{ taxes?: { tax_id: string; tax_name: string; tax_percentage: number; tax_type?: string; tax_specific_type?: string }[] }>('GET', '/settings/taxes');
    return (r.taxes ?? []).map((t) => ({ tax_id: String(t.tax_id), tax_name: t.tax_name, tax_percentage: Number(t.tax_percentage), tax_type: t.tax_type, tax_specific_type: t.tax_specific_type }));
  }

  /** Customers, invoices and payments to Zoho (with voids), then payments recorded in Zoho back to UBOS. At most about 150 items per run. */
  zohoSync(trigger: 'manual' | 'auto', userId: string | null) {
    return this.once('zoho', async () => {
      let client: Awaited<ReturnType<AccountingService['zohoClient']>>;
      try { client = await this.zohoClient(); } catch (e) { if (trigger === 'manual') throw e; return null; }
      const { link, mapping: m, call } = client;
      const from = link.syncFrom ?? fyStart();
      const run = await this.startRun('zoho', 'push', trigger, userId, from);
      const counts: Counts = { customers: 0, invoices: 0, payments: 0, cancelled: 0, pulled: 0, waiting: 0, mismatched: 0, failed: 0 };
      const errors: RunError[] = [];
      const fail = async (entity: string, id: string, ref: string, e: unknown) => {
        const message = errMsg(e);
        counts.failed++; errors.push({ entity, ref, message });
        await this.db.tenant((tx) => this.mark(tx, 'zoho', entity, id, { state: 'failed', error: message }));
        if (/rate limit|permission was removed|token refresh/i.test(message)) throw e;
      };
      try {
        const work = await this.db.tenant(async (tx) => {
          const invs = await tx.invoice.findMany({ where: { status: { in: ['issued', 'cancelled'] }, issuedAt: { gte: from } }, include: { items: { orderBy: { position: 'asc' } } }, orderBy: { issuedAt: 'asc' }, take: 1000 });
          const recI = await this.records(tx, 'zoho', 'invoice', invs.map((i) => i.id));
          const newInv = invs.filter((i) => i.status === 'issued' && !['synced', 'cancelled'].includes(recI.get(i.id)?.state ?? '')).slice(0, 60);
          const voidInv = invs.filter((i) => i.status === 'cancelled' && recI.get(i.id)?.state === 'synced').slice(0, 30);
          const pays = await tx.payment.findMany({ where: { receivedAt: { gte: from }, source: { not: 'zoho' } }, orderBy: { receivedAt: 'asc' }, take: 1000 });
          const recP = await this.records(tx, 'zoho', 'payment', pays.map((p) => p.id));
          const newPay = pays.filter((p) => !p.isVoided && !['synced', 'cancelled'].includes(recP.get(p.id)?.state ?? '')).slice(0, 60);
          const delPay = pays.filter((p) => p.isVoided && recP.get(p.id)?.state === 'synced').slice(0, 30);
          const payInv = await tx.invoice.findMany({ where: { id: { in: newPay.map((p) => p.invoiceId).filter((x): x is string => !!x) } }, select: { id: true, issuedAt: true, number: true } });
          const customers = await tx.customer.findMany({ where: { id: { in: [...new Set([...newInv.map((i) => i.customerId), ...newPay.map((p) => p.customerId)])] } } });
          return { newInv, voidInv, recI, newPay, delPay, recP, payInv: new Map(payInv.map((i) => [i.id, i])), customers, recC: await this.records(tx, 'zoho', 'customer', customers.map((c) => c.id)) };
        });

        // Customers
        const contactOf = new Map<string, string>();
        for (const c of work.customers) {
          const rec = work.recC.get(c.id);
          const f = fp(c.name, c.gstin, c.email, c.mobile, c.billingAddress, c.stateCode);
          if (rec?.state === 'synced' && rec.externalId && rec.fingerprint === f) { contactOf.set(c.id, rec.externalId); continue; }
          const pos = ZOHO_STATE[c.stateCode ?? c.gstin?.slice(0, 2) ?? ''];
          const body = (name: string) => ({ contact_name: name, contact_type: 'customer', gst_treatment: c.gstin ? 'business_gst' : 'consumer', ...(c.gstin ? { gst_no: c.gstin } : {}), ...(pos ? { place_of_contact: pos } : {}), notes: `UBOS ${c.code}`, ...(c.billingAddress ? { billing_address: { address: c.billingAddress.slice(0, 500) } } : {}), ...(c.email || c.mobile ? { contact_persons: [{ first_name: c.name.slice(0, 100), email: c.email ?? undefined, phone: c.mobile ?? undefined, is_primary_contact: true }] } : {}) });
          try {
            let r: { contact: { contact_id: string } };
            const send = (name: string) => rec?.state === 'synced' && rec.externalId ? call<typeof r>('PUT', `/contacts/${rec.externalId}`, body(name)) : call<typeof r>('POST', '/contacts', body(name));
            try { r = await send(c.name); } catch (e) { if (!/already exists/i.test(errMsg(e))) throw e; r = await send(`${c.name} (${c.code})`); }
            contactOf.set(c.id, r.contact.contact_id);
            await this.db.tenant((tx) => this.mark(tx, 'zoho', 'customer', c.id, { externalId: r.contact.contact_id, state: 'synced', fingerprint: f, error: null }));
            counts.customers++;
          } catch (e) { await fail('customer', c.id, c.code, e); }
        }

        // Invoices
        for (const inv of work.newInv) {
          const contact = contactOf.get(inv.customerId);
          if (!contact) { counts.waiting++; continue; }
          try {
            const inter = inv.igstPaise > 0;
            const line_items = inv.items.map((i) => {
              const tax = i.gstBp ? m.taxes[String(i.gstBp)]?.[inter ? 'inter' : 'intra'] : undefined;
              if (i.gstBp && !tax) throw new Error(`No Zoho tax chosen for ${i.gstBp / 100}% GST (${inter ? 'other state' : 'same state'}). Set it under Zoho Books → Taxes.`);
              return { name: i.description.slice(0, 100), description: i.description, rate: money(i.unitPaise), quantity: i.qty, ...(i.discountPaise ? { discount: money(i.discountPaise) } : {}), ...(i.hsnSac ? { hsn_or_sac: i.hsnSac } : {}), ...(tax ? { tax_id: tax } : {}) };
            });
            const body = {
              customer_id: contact, invoice_number: inv.number, date: isoDay(inv.issuedAt!), ...(inv.dueAt ? { due_date: isoDay(inv.dueAt) } : {}),
              ...(ZOHO_STATE[inv.placeOfSupply] ? { place_of_supply: ZOHO_STATE[inv.placeOfSupply] } : {}), gst_treatment: inv.customerGstin ? 'business_gst' : 'consumer', ...(inv.customerGstin ? { gst_no: inv.customerGstin } : {}),
              discount_type: 'item_level', is_discount_before_tax: true, is_inclusive_tax: false, line_items,
              ...(inv.roundOffPaise ? { adjustment: money(inv.roundOffPaise), adjustment_description: 'Round off' } : {}), ...(inv.notes ? { notes: inv.notes.slice(0, 1000) } : {}), ...(inv.terms ? { terms: inv.terms.slice(0, 1000) } : {}),
            };
            const r = await call<{ invoice: { invoice_id: string; total: number } }>('POST', '/invoices', body, { ignore_auto_number_generation: 'true' });
            await call('POST', `/invoices/${r.invoice.invoice_id}/status/sent`);
            const theirs = Math.round(Number(r.invoice.total) * 100);
            const warn = theirs !== inv.totalPaise ? `Zoho total ₹${money(theirs)} differs from UBOS ₹${money(inv.totalPaise)}; check the tax mapping` : null;
            if (warn) { counts.mismatched++; errors.push({ entity: 'invoice', ref: inv.number!, message: warn }); }
            await this.db.tenant((tx) => this.mark(tx, 'zoho', 'invoice', inv.id, { externalId: r.invoice.invoice_id, state: 'synced', error: warn }));
            work.recI.set(inv.id, { externalId: r.invoice.invoice_id, state: 'synced', fingerprint: null });
            counts.invoices++;
          } catch (e) { await fail('invoice', inv.id, inv.number ?? inv.id, e); }
        }
        for (const inv of work.voidInv) {
          try {
            await call('POST', `/invoices/${work.recI.get(inv.id)!.externalId}/status/void`);
            await this.db.tenant((tx) => this.mark(tx, 'zoho', 'invoice', inv.id, { externalId: work.recI.get(inv.id)!.externalId, state: 'cancelled', error: null }));
            counts.cancelled++;
          } catch (e) { await fail('invoice', inv.id, inv.number ?? inv.id, e); }
        }

        // Payments. One on an invoice waits until that invoice is in Zoho, unless the invoice is older than the sync start.
        for (const p of work.newPay) {
          const contact = contactOf.get(p.customerId);
          const inv = p.invoiceId ? work.payInv.get(p.invoiceId) : undefined;
          const zInv = inv ? work.recI.get(inv.id) : undefined;
          if (!contact || (inv && zInv?.state !== 'synced' && inv.issuedAt && inv.issuedAt >= from)) { counts.waiting++; continue; }
          try {
            const body = {
              customer_id: contact, payment_mode: m.modes[p.mode] ?? 'Bank Transfer', amount: money(p.amountPaise), date: isoDay(p.receivedAt),
              reference_number: [p.receiptNumber, p.reference].filter(Boolean).join(' / ').slice(0, 100), ...(p.note ? { description: p.note.slice(0, 500) } : {}),
              ...(m.depositAccountId ? { account_id: m.depositAccountId } : {}), invoices: zInv?.state === 'synced' ? [{ invoice_id: zInv.externalId, amount_applied: money(p.amountPaise) }] : [],
            };
            const r = await call<{ payment: { payment_id: string } }>('POST', '/customerpayments', body);
            await this.db.tenant((tx) => this.mark(tx, 'zoho', 'payment', p.id, { externalId: r.payment.payment_id, state: 'synced', error: null }));
            counts.payments++;
          } catch (e) { await fail('payment', p.id, p.receiptNumber ?? p.id, e); }
        }
        for (const p of work.delPay) {
          try {
            const ext = work.recP.get(p.id)!.externalId!;
            await call('DELETE', `/customerpayments/${ext}`);
            await this.db.tenant((tx) => this.mark(tx, 'zoho', 'payment', p.id, { externalId: ext, state: 'cancelled', error: null }));
            counts.cancelled++;
          } catch (e) { await fail('payment', p.id, p.receiptNumber ?? p.id, e); }
        }

        // Payments recorded in Zoho on invoices that came from UBOS.
        if (m.pullPayments) counts.pulled = await this.zohoPull(call, errors, counts);

        await this.db.tenant((tx) => tx.accountingLink.update({ where: { id: link.id }, data: { lastSyncAt: new Date(), lastError: errors.find((x) => !/differs from UBOS/.test(x.message))?.message ?? null, status: 'active' } }));
        return this.finishRun(run.id, counts, errors);
      } catch (e) {
        const message = errMsg(e);
        await this.db.tenant((tx) => tx.accountingLink.update({ where: { id: link.id }, data: { lastError: message, lastSyncAt: new Date(), ...(/permission was removed/.test(message) ? { status: 'error' } : {}) } }));
        return this.finishRun(run.id, counts, errors, message);
      }
    });
  }

  private async zohoPull(call: <T>(method: string, path: string, body?: unknown) => Promise<T>, errors: RunError[], counts: Counts) {
    const open = await this.db.tenant(async (tx) => {
      const recs = await tx.accountingRecord.findMany({ where: { provider: 'zoho', entity: 'invoice', state: 'synced' }, select: { entityId: true, externalId: true } });
      const invs = await tx.invoice.findMany({ where: { id: { in: recs.map((r) => r.entityId) }, status: 'issued' }, orderBy: { issuedAt: 'desc' } });
      const ext = new Map(recs.map((r) => [r.entityId, r.externalId!]));
      return invs.filter((i) => i.duePaise > 0).slice(0, 40).map((i) => ({ inv: i, zid: ext.get(i.id)! }));
    });
    let pulled = 0;
    for (const { inv, zid } of open) {
      let list: { payment_id: string; payment_number?: string; payment_mode?: string; date: string; reference_number?: string; amount: number }[];
      try { list = (await call<{ payments?: typeof list }>('GET', `/invoices/${zid}/payments`)).payments ?? []; }
      catch (e) { counts.failed++; errors.push({ entity: 'invoice', ref: inv.number ?? inv.id, message: `Could not read payments: ${errMsg(e)}` }); continue; }
      if (!list.length) continue;
      const known = new Set((await this.db.tenant((tx) => tx.accountingRecord.findMany({ where: { provider: 'zoho', entity: 'payment', externalId: { in: list.map((p) => String(p.payment_id)) } }, select: { externalId: true } }))).map((r) => r.externalId));
      for (const p of list) {
        const pid = String(p.payment_id);
        if (known.has(pid)) continue;
        const amountPaise = Math.round(Number(p.amount) * 100);
        try {
          await this.db.tenant(async (tx) => {
            const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: inv.id } });
            if (fresh.status !== 'issued') throw new Error('The invoice is cancelled in UBOS');
            if (amountPaise <= 0 || amountPaise > fresh.duePaise) throw new Error(`₹${money(amountPaise)} is more than what is due in UBOS`);
            const pay = await recordInvoicePayment(tx, fresh, { amountPaise, mode: modeFromZoho(p.payment_mode), reference: (p.reference_number || `Zoho ${p.payment_number ?? pid}`).slice(0, 100), receivedAt: new Date(`${p.date}T12:00:00+05:30`), userId: null, source: 'zoho' });
            await this.mark(tx, 'zoho', 'payment', pay.id, { externalId: pid, state: 'synced', error: null });
          });
          pulled++;
        } catch (e) { counts.failed++; errors.push({ entity: 'payment', ref: `Zoho ${p.payment_number ?? pid} on ${inv.number}`, message: errMsg(e) }); }
      }
    }
    return pulled;
  }

  async zohoDisconnect() {
    const link = await this.db.tenant((tx) => this.link(tx, 'zoho'));
    if (!link) return;
    if (link.configEncrypted) {
      const s = JSON.parse(decrypt(link.configEncrypted)) as ZohoSecret;
      await fetch(`${s.accountsUrl}/oauth/v2/token/revoke?${new URLSearchParams({ token: s.refresh })}`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    }
    await this.db.tenant(async (tx) => {
      await tx.accountingLink.update({ where: { id: link.id }, data: { status: 'disconnected', configEncrypted: null, autoSync: false } });
      await this.db.audit(tx, { entity: 'accounting_link', entityId: link.id, action: 'accounting.zoho_disconnected' });
    });
  }

  /** Scheduler: Zoho syncs on its own every ACCOUNTING_SYNC_MS (15 minutes) when the admin turned it on. */
  async runDue() {
    const link = await this.db.tenant((tx) => this.link(tx, 'zoho'));
    const every = Number(process.env.ACCOUNTING_SYNC_MS ?? 900_000);
    if (!link || link.status !== 'active' || !link.autoSync || (link.lastSyncAt && Date.now() - link.lastSyncAt.getTime() < every)) return;
    await this.zohoSync('auto', null).catch((e) => this.log.error(errMsg(e)));
  }
}

export const zohoCallback = () => `${(process.env.API_PUBLIC_URL ?? 'http://localhost:4000').replace(/\/$/, '')}/connect/zoho/callback`;
