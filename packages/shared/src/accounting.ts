/** Accounting sync helpers (Tally XML, Zoho Books codes). Money in whole paise; Tally amounts are rupees with 2 decimals, debit negative. */
import { GST_STATES } from './gst';

export const ACCOUNTING_PROVIDERS = ['tally', 'zoho'] as const;
export type AccountingProvider = (typeof ACCOUNTING_PROVIDERS)[number];
export const PAYMENT_MODES = ['cash', 'upi', 'card', 'bank', 'cheque', 'online'] as const;

export interface TallyMapping {
  company: string; // empty = the company open in Tally
  partyGroup: string; partyName: 'name' | 'name_code';
  salesLedger: string; cgstLedger: string; sgstLedger: string; igstLedger: string; roundOffLedger: string; inputGstLedger: string;
  salesType: string; creditType: string; receiptType: string; paymentType: string;
  modeLedgers: Record<string, string>; // payment mode → cash or bank ledger
  expenseLedgers: Record<string, string>; // expense category id → ledger (default: the category name)
  includeExpenses: boolean;
}

export const DEFAULT_TALLY_MAPPING: TallyMapping = {
  company: '', partyGroup: 'Sundry Debtors', partyName: 'name_code',
  salesLedger: 'Sales', cgstLedger: 'Output CGST', sgstLedger: 'Output SGST', igstLedger: 'Output IGST', roundOffLedger: 'Round Off', inputGstLedger: 'Input GST',
  salesType: 'Sales', creditType: 'Credit Note', receiptType: 'Receipt', paymentType: 'Payment',
  modeLedgers: { cash: 'Cash', upi: 'Bank', card: 'Bank', bank: 'Bank', cheque: 'Bank', online: 'Bank' },
  expenseLedgers: {}, includeExpenses: true,
};

export interface ZohoMapping {
  taxes: Record<string, { intra?: string; inter?: string }>; // GST rate in basis points → Zoho tax ids
  modes: Record<string, string>; // UBOS payment mode → Zoho payment mode
  depositAccountId: string; // empty = Zoho's default
  pullPayments: boolean;
}

export const DEFAULT_ZOHO_MAPPING: ZohoMapping = {
  taxes: {}, depositAccountId: '', pullPayments: true,
  modes: { cash: 'Cash', upi: 'Bank Transfer', card: 'Credit Card', bank: 'Bank Transfer', cheque: 'Check', online: 'Bank Transfer' },
};

/** Zoho Books' place-of-supply codes for each GST state code. */
export const ZOHO_STATE: Record<string, string> = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK', '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR', '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ', '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB',
  '20': 'JH', '21': 'OD', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN', '27': 'MH', '29': 'KA', '30': 'GA', '31': 'LD', '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TG', '37': 'AP', '38': 'LA',
};

/** A Zoho payment mode back to a UBOS one (payments recorded in Zoho). */
export function modeFromZoho(m: string | null | undefined): (typeof PAYMENT_MODES)[number] {
  const s = (m ?? '').toLowerCase();
  if (s.includes('cash')) return 'cash';
  if (s.includes('check') || s.includes('cheque')) return 'cheque';
  if (s.includes('card')) return 'card';
  if (s.includes('upi')) return 'upi';
  if (s.includes('bank')) return 'bank';
  return 'online';
}

/** Zoho's taxes list → a guess at the tax for each GST rate (a tax group for within the state, IGST across states). */
export function guessZohoTaxes(taxes: { tax_id: string; tax_percentage: number; tax_type?: string; tax_specific_type?: string }[]) {
  const out: ZohoMapping['taxes'] = {};
  for (const t of taxes) {
    const bp = String(Math.round(Number(t.tax_percentage) * 100));
    if (bp === '0') continue;
    out[bp] ??= {};
    if (t.tax_type === 'tax_group') out[bp].intra ??= t.tax_id;
    else if ((t.tax_specific_type ?? '').toLowerCase() === 'igst') out[bp].inter ??= t.tax_id;
  }
  return out;
}

export const rupeesStr = (paise: number) => (paise / 100).toFixed(2);
export const tallyDate = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).replace(/-/g, '');
export const isoDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const xml = (s: string | number | null | undefined) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export interface TallyParty { ledger: string; gstin?: string | null; stateCode?: string | null; address?: string | null; email?: string | null; mobile?: string | null }
export interface TallyInvoice { remoteId: string; number: string; date: Date; party: string; gstin?: string | null; placeOfSupply: string; taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number; narration?: string | null; cancel?: boolean; against?: string | null; extra?: boolean }
export interface TallyReceipt { remoteId: string; number: string; date: Date; party: string; amount: number; mode: string; againstInvoice?: string | null; narration?: string | null; cancel?: boolean }
export interface TallyExpense { remoteId: string; number: string; date: Date; ledger: string; amount: number; gst: number; mode: string; narration?: string | null; cancel?: boolean }

const envelope = (report: 'All Masters' | 'Vouchers', company: string, body: string) =>
  `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME>${company ? `<STATICVARIABLES><SVCURRENTCOMPANY>${xml(company)}</SVCURRENTCOMPANY></STATICVARIABLES>` : ''}</REQUESTDESC><REQUESTDATA>${body}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

const ledgerXml = (name: string, parent: string, extra = '') => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xml(name)}"><NAME.LIST><NAME>${xml(name)}</NAME></NAME.LIST><PARENT>${xml(parent)}</PARENT>${extra}</LEDGER></TALLYMESSAGE>`;

/** Party ledgers, plus (for a new company) the sales, tax, round-off, cash/bank and expense ledgers. */
export function tallyMastersXml(m: TallyMapping, parties: TallyParty[], o: { fixed?: boolean; expenseLedgers?: string[] } = {}) {
  const parts = parties.map((p) => ledgerXml(p.ledger, m.partyGroup,
    `<ISBILLWISEON>Yes</ISBILLWISEON>${p.gstin ? `<PARTYGSTIN>${xml(p.gstin)}</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : '<GSTREGISTRATIONTYPE>Unregistered/Consumer</GSTREGISTRATIONTYPE>'}${p.stateCode && GST_STATES[p.stateCode] ? `<LEDSTATENAME>${xml(GST_STATES[p.stateCode])}</LEDSTATENAME><COUNTRYNAME>India</COUNTRYNAME>` : ''}${p.address ? `<ADDRESS.LIST><ADDRESS>${xml(p.address.slice(0, 250))}</ADDRESS></ADDRESS.LIST>` : ''}${p.email ? `<EMAIL>${xml(p.email)}</EMAIL>` : ''}${p.mobile ? `<LEDGERMOBILE>${xml(p.mobile)}</LEDGERMOBILE>` : ''}`));
  if (o.fixed) {
    const seen = new Set<string>();
    const add = (name: string, parent: string, extra = '') => { if (!name || seen.has(name)) return; seen.add(name); parts.push(ledgerXml(name, parent, extra)); };
    add(m.salesLedger, 'Sales Accounts');
    add(m.cgstLedger, 'Duties & Taxes', '<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>Central Tax</GSTDUTYHEAD>');
    add(m.sgstLedger, 'Duties & Taxes', '<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>State Tax</GSTDUTYHEAD>');
    add(m.igstLedger, 'Duties & Taxes', '<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>Integrated Tax</GSTDUTYHEAD>');
    add(m.inputGstLedger, 'Duties & Taxes', '<TAXTYPE>GST</TAXTYPE>');
    add(m.roundOffLedger, 'Indirect Expenses');
    for (const [mode, name] of Object.entries(m.modeLedgers)) add(name, mode === 'cash' ? 'Cash-in-Hand' : 'Bank Accounts');
    for (const name of o.expenseLedgers ?? []) add(name, 'Indirect Expenses');
  }
  return envelope('All Masters', m.company, parts.join(''));
}

const entry = (ledger: string, paise: number, bill?: { name: string; type: 'New Ref' | 'Agst Ref' | 'On Account' }) => {
  // Tally: debit is negative with ISDEEMEDPOSITIVE Yes; credit positive with No.
  const amt = rupeesStr(paise);
  return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${paise < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>${bill ? 'Yes' : 'No'}</ISPARTYLEDGER><AMOUNT>${amt}</AMOUNT>${bill ? `<BILLALLOCATIONS.LIST><NAME>${xml(bill.name)}</NAME><BILLTYPE>${bill.type}</BILLTYPE><AMOUNT>${amt}</AMOUNT></BILLALLOCATIONS.LIST>` : ''}</ALLLEDGERENTRIES.LIST>`;
};
const cancelXml = (remoteId: string, type: string, number: string, date: Date) =>
  `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${xml(remoteId)}" VCHTYPE="${xml(type)}" ACTION="Cancel"><DATE>${tallyDate(date)}</DATE><VOUCHERTYPENAME>${xml(type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(number)}</VOUCHERNUMBER></VOUCHER></TALLYMESSAGE>`;
const voucher = (remoteId: string, type: string, number: string, date: Date, head: string, entries: string[]) =>
  `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${xml(remoteId)}" VCHTYPE="${xml(type)}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${tallyDate(date)}</DATE><VOUCHERTYPENAME>${xml(type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(number)}</VOUCHERNUMBER><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${head}${entries.join('')}</VOUCHER></TALLYMESSAGE>`;

/** The ledger lines of one voucher, in paise, debit negative. They always add up to zero. */
export function invoiceLines(m: TallyMapping, i: TallyInvoice) {
  const lines: [string, number][] = [[i.party, -i.total], [m.salesLedger, i.taxable]];
  if (i.cgst) lines.push([m.cgstLedger, i.cgst]);
  if (i.sgst) lines.push([m.sgstLedger, i.sgst]);
  if (i.igst) lines.push([m.igstLedger, i.igst]);
  if (i.roundOff) lines.push([m.roundOffLedger, i.roundOff]);
  return lines;
}
export function expenseLines(m: TallyMapping, e: TallyExpense) {
  const lines: [string, number][] = [[e.ledger, -(e.amount - e.gst)]];
  if (e.gst) lines.push([m.inputGstLedger, -e.gst]);
  lines.push([m.modeLedgers[e.mode] ?? m.modeLedgers.bank ?? 'Bank', e.amount]);
  return lines;
}

export function tallyVouchersXml(m: TallyMapping, v: { invoices?: TallyInvoice[]; creditNotes?: TallyInvoice[]; refunds?: TallyReceipt[]; receipts?: TallyReceipt[]; expenses?: TallyExpense[] }) {
  const out: string[] = [];
  // A credit note is a sale the other way round, set against the invoice it corrects. A debit note (extra) is one more sale on it:
  // Tally's own Debit Note voucher is for purchase returns.
  for (const [i, back] of [...(v.invoices ?? []).map((x) => [x, false] as const), ...(v.creditNotes ?? []).map((x) => [x, !x.extra] as const)]) {
    const type = back ? m.creditType : m.salesType;
    if (i.cancel) { out.push(cancelXml(i.remoteId, type, i.number, i.date)); continue; }
    const state = GST_STATES[i.placeOfSupply] ?? '';
    const head = `<PARTYLEDGERNAME>${xml(i.party)}</PARTYLEDGERNAME>${i.gstin ? `<PARTYGSTIN>${xml(i.gstin)}</PARTYGSTIN>` : ''}${state ? `<PLACEOFSUPPLY>${xml(state)}</PLACEOFSUPPLY><STATENAME>${xml(state)}</STATENAME>` : ''}<REFERENCE>${xml(i.against ?? i.number)}</REFERENCE>${i.narration ? `<NARRATION>${xml(i.narration)}</NARRATION>` : ''}`;
    out.push(voucher(i.remoteId, type, i.number, i.date, head, invoiceLines(m, i).map(([l, p], n) => entry(l, back ? -p : p, n === 0 ? { name: i.against ?? i.number, type: i.against ? 'Agst Ref' : 'New Ref' } : undefined))));
  }
  for (const r of v.receipts ?? []) {
    if (r.cancel) { out.push(cancelXml(r.remoteId, m.receiptType, r.number, r.date)); continue; }
    const bank = m.modeLedgers[r.mode] ?? m.modeLedgers.bank ?? 'Bank';
    const head = `<PARTYLEDGERNAME>${xml(r.party)}</PARTYLEDGERNAME>${r.narration ? `<NARRATION>${xml(r.narration)}</NARRATION>` : ''}`;
    out.push(voucher(r.remoteId, m.receiptType, r.number, r.date, head, [entry(r.party, r.amount, r.againstInvoice ? { name: r.againstInvoice, type: 'Agst Ref' } : { name: r.number, type: 'On Account' }), entry(bank, -r.amount)]));
  }
  for (const r of v.refunds ?? []) {
    const head = `<PARTYLEDGERNAME>${xml(r.party)}</PARTYLEDGERNAME>${r.narration ? `<NARRATION>${xml(r.narration)}</NARRATION>` : ''}`;
    out.push(voucher(r.remoteId, m.paymentType, r.number, r.date, head, [entry(r.party, -r.amount, { name: r.againstInvoice ?? r.number, type: r.againstInvoice ? 'Agst Ref' : 'On Account' }), entry(m.modeLedgers[r.mode] ?? m.modeLedgers.bank ?? 'Bank', r.amount)]));
  }
  for (const e of v.expenses ?? []) {
    if (e.cancel) { out.push(cancelXml(e.remoteId, m.paymentType, e.number, e.date)); continue; }
    const head = e.narration ? `<NARRATION>${xml(e.narration)}</NARRATION>` : '';
    out.push(voucher(e.remoteId, m.paymentType, e.number, e.date, head, expenseLines(m, e).map(([l, p]) => entry(l, p))));
  }
  return envelope('Vouchers', m.company, out.join(''));
}

/** Tally's answer to an import: how many were created, altered, cancelled, and the error lines. */
export function parseTallyResponse(body: string) {
  const n = (tag: string) => Number(new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`, 'i').exec(body)?.[1] ?? 0);
  const lineErrors = [...body.matchAll(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/gi)].map((x) => x[1].trim()).filter(Boolean);
  return { created: n('CREATED'), altered: n('ALTERED'), cancelled: n('CANCELLED'), deleted: n('DELETED'), errors: n('ERRORS') + n('EXCEPTIONS'), lineErrors };
}
