// Start a business (8.1): which registrations an Indian business needs, and the recurring filing dates that follow
// from them. Rules checked on 24 Dec 2026; they guide the owner, they are not legal advice, and governments extend
// or change dates by notification.

export const BUSINESS_ENTITIES = {
  proprietorship: 'Sole proprietorship (one owner)', partnership: 'Partnership firm', llp: 'LLP',
  private_limited: 'Private limited company', opc: 'One person company (OPC)',
} as const;
export type BusinessEntity = keyof typeof BUSINESS_ENTITIES;
export const SUPPLY_KINDS = { goods: 'Goods only', services: 'Services only', both: 'Goods and services' } as const;
export type SupplyKind = keyof typeof SUPPLY_KINDS;
export const GST_SCHEMES = {
  none: 'Not registered for GST', monthly: 'Registered, monthly returns', quarterly: 'Registered, quarterly returns (QRMP)', composition: 'Registered, composition scheme',
} as const;
export type GstScheme = keyof typeof GST_SCHEMES;

export interface BusinessProfileInput {
  entity: BusinessEntity;
  stateCode: string; // GST state code, e.g. 27
  supply: SupplyKind;
  turnoverLakh: number; // expected (or last) yearly turnover
  employees: number;
  interstate: boolean; // sells to other states
  marketplace: boolean; // sells on Amazon, Flipkart ...
  food: boolean;
  importExport: boolean;
  premises: boolean; // shop, office or godown
  gstScheme: GstScheme;
  deductsTds: boolean;
  taxAudit: boolean;
  startedOn: string | null; // YYYY-MM-DD: no filing dates for periods that ended before this day
}

// ── Registrations ──
export type StepLevel = 'must' | 'suggested';
/** `why` may hold {limit}, filled from `vars` when shown (so it can be translated). */
export interface BusinessStep { key: string; title: string; why: string; vars?: Record<string, number>; level: StepLevel; documents: string[]; url: string | null }

const TEN_LAKH_STATES = new Set(['13', '14', '15', '16']); // Nagaland, Manipur, Mizoram, Tripura
const NO_FORTY_LAKH = new Set(['05', '11', '12', '13', '14', '15', '16', '17', '34', '36']); // goods stay at 20 lakh (or 10)

/** Yearly turnover (in lakh) above which GST registration is compulsory: 40 only for goods alone, in most states. */
export function gstLimitLakh(supply: SupplyKind, stateCode: string): number {
  if (TEN_LAKH_STATES.has(stateCode)) return 10;
  return supply === 'goods' && !NO_FORTY_LAKH.has(stateCode) ? 40 : 20;
}

export function gstRequired(p: BusinessProfileInput): boolean {
  if (p.turnoverLakh > gstLimitLakh(p.supply, p.stateCode)) return true;
  return p.supply !== 'services' && (p.interstate || p.marketplace);
}

const isCompany = (e: BusinessEntity) => e === 'private_limited' || e === 'opc';

/** The registrations and papers this business needs, in the order to do them. */
export function businessSteps(p: BusinessProfileInput): BusinessStep[] {
  const out: BusinessStep[] = [];
  const add = (key: string, title: string, why: string, level: StepLevel, documents: string[], url: string | null, vars?: Record<string, number>) => { out.push({ key, title, why, level, documents, url, ...(vars ? { vars } : {}) }); };
  const company = isCompany(p.entity);
  if (company) add('incorporation', 'Company incorporation (SPICe+)', 'The company exists only after the Registrar issues its certificate. PAN and TAN come with it.', 'must', ['PAN, photo and address proof of directors', 'Digital signature (DSC)', 'Registered office proof', 'MoA and AoA'], 'https://www.mca.gov.in');
  if (p.entity === 'llp') add('incorporation', 'LLP incorporation (FiLLiP)', 'The LLP exists only after the Registrar issues its certificate.', 'must', ['ID and address proof of partners', 'Digital signature (DSC)', 'Registered office proof'], 'https://www.mca.gov.in');
  if (p.entity === 'llp') add('llp_agreement', 'LLP agreement (Form 3)', 'File it within 30 days of incorporation.', 'must', ['Signed LLP agreement on stamp paper'], 'https://www.mca.gov.in');
  if (p.entity === 'partnership') add('partnership_deed', 'Partnership deed', 'Banks and GST ask for it, and it settles shares and duties in writing.', 'must', ['Deed on stamp paper signed by all partners', 'PAN and address proof of partners'], null);
  add('pan', p.entity === 'proprietorship' ? 'PAN of the owner' : 'PAN of the business', p.entity === 'proprietorship' ? 'A proprietorship uses the owner’s own PAN for tax.' : 'Needed for the bank account, GST and tax returns.', 'must', p.entity === 'proprietorship' ? ['Aadhaar of the owner'] : ['Registration certificate or deed'], 'https://www.incometax.gov.in');
  add('bank', p.entity === 'proprietorship' ? 'Bank account for the business' : 'Current account in the business name', 'Keeps business money apart from personal money.', 'must', ['PAN', 'Address proof', 'Registration proof (Udyam, GST or certificate)'], null);
  if (company) add('commencement', 'Declaration of commencement (INC-20A)', 'File within 180 days of incorporation, before starting business or borrowing.', 'must', ['Bank statement showing the share money received'], 'https://www.mca.gov.in');
  if (company) add('first_auditor', 'Appoint the first auditor', 'The board appoints an auditor within 30 days of incorporation.', 'must', ['Auditor’s consent letter', 'Board resolution'], 'https://www.mca.gov.in');
  const limit = gstLimitLakh(p.supply, p.stateCode);
  const gstMust = gstRequired(p);
  add('gst', 'GST registration', gstMust
    ? (p.turnoverLakh > limit ? 'Your turnover is above the ₹{limit} lakh limit for your state.' : 'Selling goods to other states or on online marketplaces generally needs GST at any turnover.')
    : 'Not compulsory yet: your limit is ₹{limit} lakh a year. Useful if your customers want GST bills.', gstMust ? 'must' : 'suggested', ['PAN', 'Photo', 'Address proof of the place of business', 'Bank details'], 'https://www.gst.gov.in', { limit });
  add('udyam', 'Udyam (MSME) registration', 'Free on the government website. Helps with loans, tenders and late payments. Do not pay an agent for it.', 'suggested', ['Aadhaar', 'PAN', 'GSTIN, if you have one'], 'https://udyamregistration.gov.in');
  if (p.deductsTds || company) add('tan', 'TAN (tax deduction number)', 'Needed before you deduct tax from salary, rent or contractor payments.', p.deductsTds ? 'must' : 'suggested', ['PAN'], 'https://www.incometax.gov.in');
  if (p.premises) add('shop_act', 'Shops and Establishments registration', 'Most states ask for it for a shop or office. The time limit and fee differ by state: check your state’s labour department.', 'must', ['Address proof', 'PAN', 'Owner’s ID'], null);
  if (p.premises) add('trade_licence', 'Trade licence from the municipality', 'Many cities need it for shops, workshops and food outlets. Ask your municipal office.', 'suggested', ['Address proof', 'Rent agreement or property tax receipt'], null);
  if (p.food) add('fssai', p.turnoverLakh <= 150 ? 'FSSAI registration' : p.turnoverLakh <= 5000 ? 'FSSAI state licence' : 'FSSAI central licence', 'Every food business needs it before it starts. From April 2026: registration up to ₹1.5 crore, state licence up to ₹50 crore, central above that.', 'must', ['Photo', 'ID proof', 'Address proof of the premises'], 'https://foscos.fssai.gov.in');
  if (p.importExport) add('iec', 'Import Export Code (IEC)', 'Needed to import or export goods.', 'must', ['PAN', 'Bank certificate or cancelled cheque', 'Address proof'], 'https://www.dgft.gov.in');
  if (p.employees >= 20) add('epf', 'Provident Fund (EPFO) registration', 'Compulsory from 20 employees.', 'must', ['PAN', 'Employee list', 'Bank details'], 'https://registration.shramsuvidha.gov.in');
  if (p.employees >= 10) add('esi', 'ESI registration', 'Compulsory from 10 employees in most states. Register within 15 days.', 'must', ['PAN', 'Employee list', 'Bank details'], 'https://registration.shramsuvidha.gov.in');
  if (p.employees >= 1) add('professional_tax', 'Professional tax', 'Some states charge it on salaries. Check whether yours does.', 'suggested', ['PAN', 'Employee list'], null);
  add('trademark', 'Trademark for your brand name', 'Search first, so you do not build a name someone else owns.', 'suggested', ['Logo or brand name', 'Owner’s ID'], 'https://ipindia.gov.in');
  if (p.entity !== 'proprietorship') add('startup_india', 'Startup India recognition (DPIIT)', 'For innovative young businesses: tax and tender benefits.', 'suggested', ['Registration certificate', 'Short note about the business'], 'https://www.startupindia.gov.in');
  return out;
}

export const STEP_STATES = { todo: 'To do', doing: 'In progress', done: 'Done', not_needed: 'Not needed' } as const;
export type StepState = keyof typeof STEP_STATES;

/** Share of the compulsory steps that are finished (or marked not needed), 0–100. */
export function setupProgress(steps: BusinessStep[], states: Record<string, StepState | undefined>) {
  const must = steps.filter((s) => s.level === 'must');
  const done = must.filter((s) => states[s.key] === 'done' || states[s.key] === 'not_needed').length;
  return { done, total: must.length, pct: must.length ? Math.round((done / must.length) * 100) : 100 };
}

// ── Filing dates ──
export type DueKind = 'gst' | 'tds' | 'payroll' | 'income_tax' | 'company' | 'own';
export const DUE_KINDS: Record<DueKind, string> = { gst: 'GST', tds: 'TDS', payroll: 'PF and ESI', income_tax: 'Income tax', company: 'Company or LLP', own: 'Your own' };
export interface DueDate { key: string; title: string; period: string; dueOn: string; kind: DueKind }

// Quarterly GSTR-3B is due on the 22nd in these states and on the 24th in the others.
export const QRMP_22 = new Set(['22', '23', '24', '25', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const fyLabel = (startYear: number) => `FY ${startYear}-${pad((startYear + 1) % 100)}`;

/**
 * Filing dates between two days (inclusive), earliest first. The usual dates are used: government extensions are not
 * known here, and a date on a holiday is kept as it is.
 */
export function dueDates(p: BusinessProfileInput, from: string, to: string): DueDate[] {
  const out: DueDate[] = [];
  const add = (key: string, title: string, period: string, periodEnd: string, dueOn: string, kind: DueKind) => {
    if (dueOn < from || dueOn > to || (p.startedOn && periodEnd < p.startedOn)) return;
    out.push({ key: `${key}:${periodEnd.slice(0, 7)}`, title, period, dueOn, kind });
  };
  const company = isCompany(p.entity);
  const corporate = company || p.entity === 'llp';
  // Every month whose filing could fall in the range: yearly filings are due up to a year after the period.
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  for (let i = fy * 12 + fm - 1 - 12; i <= ty * 12 + tm - 1 + 1; i++) {
    const y = Math.floor(i / 12), m = (i % 12) + 1;
    const end = ymd(y, m, lastDay(y, m));
    const label = `${MONTHS[m - 1]} ${y}`;
    const next = (day: number, ahead = 1) => { const j = i + ahead; const yy = Math.floor(j / 12), mm = (j % 12) + 1; return ymd(yy, mm, Math.min(day, lastDay(yy, mm))); };
    const quarterEnd = m % 3 === 0;
    const quarter = `${MONTHS[(m + 9) % 12]}–${label}`;
    const fyEnd = m === 3;
    const year = fyLabel(y - 1);

    if (p.gstScheme === 'monthly') {
      add('gstr1', 'GSTR-1 (sales return)', label, end, next(11), 'gst');
      add('gstr3b', 'GSTR-3B (summary return and tax)', label, end, next(20), 'gst');
    }
    if (p.gstScheme === 'quarterly') {
      if (quarterEnd) {
        add('gstr1', 'GSTR-1 (quarterly sales return)', quarter, end, next(13), 'gst');
        add('gstr3b', 'GSTR-3B (quarterly return and tax)', quarter, end, next(QRMP_22.has(p.stateCode) ? 22 : 24), 'gst');
      } else add('pmt06', 'GST payment (PMT-06)', label, end, next(25), 'gst');
    }
    if (p.gstScheme === 'composition') {
      if (quarterEnd) add('cmp08', 'CMP-08 (composition tax)', quarter, end, next(18), 'gst');
      if (fyEnd) add('gstr4', 'GSTR-4 (composition yearly return)', year, end, next(30, 3), 'gst');
    }
    if ((p.gstScheme === 'monthly' || p.gstScheme === 'quarterly') && fyEnd && p.turnoverLakh > 200) add('gstr9', 'GSTR-9 (yearly GST return)', year, end, next(31, 9), 'gst');

    if (p.deductsTds) {
      add('tds_pay', 'Deposit TDS', label, end, m === 3 ? next(30) : next(7), 'tds');
      if (quarterEnd) add('tds_return', 'Quarterly TDS return', quarter, end, m === 3 ? next(31, 2) : next(31), 'tds');
    }
    if (p.employees >= 20) add('pf', 'PF payment and return (ECR)', label, end, next(15), 'payroll');
    if (p.employees >= 10) add('esi', 'ESI payment', label, end, next(15), 'payroll');

    // Advance tax is paid inside the year: the instalment months are June, September, December and March.
    const share = ({ 6: 15, 9: 45, 12: 75, 3: 100 } as Record<number, number>)[m];
    if (share) add('advance_tax', `Advance tax (${share}% of the year’s tax)`, fyLabel(m === 3 ? y - 1 : y), end, ymd(y, m, 15), 'income_tax');
    if (fyEnd) add('itr', 'Income tax return', year, end, company || p.taxAudit ? next(31, 7) : next(31, 5), 'income_tax');
    if (fyEnd && p.taxAudit) add('tax_audit', 'Tax audit report', year, end, next(30, 6), 'income_tax');

    if (fyEnd && p.entity === 'llp') {
      add('llp11', 'LLP Form 11 (yearly return)', year, end, next(30, 2), 'company');
      add('llp8', 'LLP Form 8 (accounts)', year, end, next(30, 7), 'company');
    }
    if (fyEnd && p.entity === 'private_limited') {
      add('agm', 'Annual general meeting', year, end, next(30, 6), 'company');
      add('aoc4', 'AOC-4 (accounts), if the AGM was on 30 Sep', year, end, next(30, 7), 'company');
      add('mgt7', 'MGT-7 or MGT-7A (yearly return), if the AGM was on 30 Sep', year, end, next(29, 8), 'company');
    }
    if (fyEnd && p.entity === 'opc') {
      add('aoc4', 'AOC-4 (accounts)', year, end, next(27, 6), 'company');
      add('mgt7', 'MGT-7A (yearly return)', year, end, next(29, 8), 'company');
    }
    if (fyEnd && corporate && p.entity !== 'llp') add('dpt3', 'DPT-3 (loans and deposits), if you have any', year, end, next(30, 3), 'company');
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title));
}

// ── Own dates ──
export const REPEATS = { none: 'Once', monthly: 'Every month', quarterly: 'Every 3 months', yearly: 'Every year' } as const;
export type Repeat = keyof typeof REPEATS;
const REPEAT_MONTHS: Record<Repeat, number> = { none: 0, monthly: 1, quarterly: 3, yearly: 12 };

/** The dates of one own reminder that fall in a range; the 31st becomes the last day of a shorter month. */
export function ownDueDates(o: { id: string; title: string; firstOn: string; repeat: Repeat }, from: string, to: string): DueDate[] {
  const [y, m, d] = o.firstOn.split('-').map(Number);
  const step = REPEAT_MONTHS[o.repeat];
  const out: DueDate[] = [];
  for (let n = 0; n < 1200; n++) {
    const i = y * 12 + m - 1 + n * step;
    const yy = Math.floor(i / 12), mm = (i % 12) + 1;
    const dueOn = ymd(yy, mm, Math.min(d, lastDay(yy, mm)));
    if (dueOn > to) break;
    if (dueOn >= from) out.push({ key: `own:${o.id}:${dueOn}`, title: o.title, period: step ? REPEATS[o.repeat] : '', dueOn, kind: 'own' });
    if (!step) break;
  }
  return out;
}

/** Whole days from one calendar day to another (negative: in the past). */
export const dayGap = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Which reminder to send today for something due in `left` days: a week before, the day before, the day itself, or just missed. */
export function dueStage(left: number): 'week' | 'tomorrow' | 'today' | 'missed' | null {
  if (left < -3 || left > 7) return null;
  return left < 0 ? 'missed' : left === 0 ? 'today' : left === 1 ? 'tomorrow' : 'week';
}
/** Papers get more notice: 30 days, 7 days, the day itself, and once after they ran out. */
export function expiryStage(left: number): 'month' | 'week' | 'today' | 'expired' | null {
  if (left > 30) return null;
  return left < 0 ? 'expired' : left === 0 ? 'today' : left <= 7 ? 'week' : 'month';
}

// ── Document locker ──
export const BUSINESS_DOC_TYPES = {
  pan: 'PAN', tan: 'TAN', gst: 'GST certificate', udyam: 'Udyam certificate', incorporation: 'Incorporation certificate', deed: 'Partnership deed or LLP agreement',
  shop_act: 'Shops and Establishments', trade_licence: 'Trade licence', fssai: 'FSSAI', iec: 'Import Export Code', labour: 'PF or ESI', bank: 'Bank papers',
  rent: 'Rent agreement', insurance: 'Insurance', trademark: 'Trademark', other: 'Other',
} as const;
export type BusinessDocType = keyof typeof BUSINESS_DOC_TYPES;
