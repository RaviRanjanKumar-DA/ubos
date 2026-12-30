// The books (8.34): double entry worked out from what is already in UBOS, plus entries made by hand.
// Every bill, payment, expense, purchase and payroll run becomes one posting. Nothing is copied, so a corrected bill corrects the books.
// A line's amount is signed: + is debit, - is credit. The lines of a posting always add up to 0.

export const BOOK_GROUPS = {
  bank: { side: 'asset', label: 'Cash and bank' }, debtors: { side: 'asset', label: 'Customers owe us' }, stock: { side: 'asset', label: 'Stock' }, tax_in: { side: 'asset', label: 'Tax to get back' }, fixed: { side: 'asset', label: 'Fixed assets' }, other_asset: { side: 'asset', label: 'Loans, deposits and advances given' },
  capital: { side: 'liability', label: 'Owner’s capital' }, loan: { side: 'liability', label: 'Loans taken' }, creditors: { side: 'liability', label: 'We owe suppliers' }, tax_out: { side: 'liability', label: 'Taxes to pay' }, staff: { side: 'liability', label: 'We owe staff' }, other_liability: { side: 'liability', label: 'Other amounts we owe' },
  sales: { side: 'income', label: 'Sales' }, other_income: { side: 'income', label: 'Other income' },
  purchases: { side: 'expense', label: 'Cost of goods' }, staff_cost: { side: 'expense', label: 'Staff cost' }, expense: { side: 'expense', label: 'Other expenses' },
} as const;
export type BookGroup = keyof typeof BOOK_GROUPS;
export const BOOK_GROUP_KEYS = Object.keys(BOOK_GROUPS) as BookGroup[];
export type BookSide = (typeof BOOK_GROUPS)[BookGroup]['side'];
export const isProfit = (g: BookGroup) => BOOK_GROUPS[g].side === 'income' || BOOK_GROUPS[g].side === 'expense';

/** Accounts every business has. `money`: money really lies there. `auto`: filled by UBOS itself, so an entry by hand is unusual. */
export const BOOK_ACCOUNTS = {
  cash: { name: 'Cash', group: 'bank', money: true }, bank: { name: 'Bank account', group: 'bank', money: true }, gateway: { name: 'Online payments on their way to the bank', group: 'bank', money: true },
  debtors: { name: 'Customers', group: 'debtors' }, stock: { name: 'Stock', group: 'stock' }, gst_in: { name: 'GST paid on purchases', group: 'tax_in' }, counter_cash: { name: 'Cash taken from or put into a counter', group: 'other_asset' },
  capital: { name: 'Owner’s capital', group: 'capital' }, drawings: { name: 'Taken out by the owner', group: 'capital' }, earlier: { name: 'Profit of earlier years', group: 'capital' },
  suppliers: { name: 'Suppliers', group: 'creditors' }, gst_out: { name: 'GST on sales', group: 'tax_out' }, gst_reverse: { name: 'GST under reverse charge', group: 'tax_out' }, tds_suppliers: { name: 'TDS kept back from suppliers', group: 'tax_out' },
  salary_due: { name: 'Salaries to pay', group: 'staff' }, staff_dues: { name: 'PF, ESI, professional tax and TDS of staff', group: 'staff' }, customer_advance: { name: 'Received without a bill', group: 'other_liability' }, commission_due: { name: 'Partner commission to pay', group: 'other_liability' },
  sales: { name: 'Sales', group: 'sales' }, interest_in: { name: 'Interest received', group: 'other_income' }, other_income: { name: 'Other income', group: 'other_income' },
  purchases: { name: 'Purchases', group: 'purchases' }, stock_change: { name: 'Change in stock', group: 'purchases' }, salaries: { name: 'Salaries', group: 'staff_cost' }, employer_dues: { name: 'Employer’s PF and ESI', group: 'staff_cost' },
  commission: { name: 'Partner commission', group: 'expense' }, bank_charges: { name: 'Bank and payment charges', group: 'expense' }, interest_out: { name: 'Interest paid', group: 'expense' }, depreciation: { name: 'Depreciation', group: 'expense' }, cash_short: { name: 'Counter cash short or over', group: 'expense' }, rounding: { name: 'Rounding', group: 'expense' },
} as const satisfies Record<string, { name: string; group: BookGroup; money?: boolean }>;
export type SystemAccount = keyof typeof BOOK_ACCOUNTS;
export interface BookAccount { code: string; name: string; group: BookGroup; money: boolean; own?: boolean; last4?: string | null; archived?: boolean }
export const systemAccounts = (): BookAccount[] => Object.entries(BOOK_ACCOUNTS).map(([code, a]) => ({ code, name: a.name, group: a.group, money: 'money' in a }));
/** Groups an own account may have. Money lies only in accounts of the group `bank`. */
export const ownCode = (id: string) => `a:${id}`;
export const categoryCode = (id: string) => `cat:${id}`;

export const BOOK_MODES = ['cash', 'upi', 'card', 'bank', 'cheque', 'online'] as const;
export const DEFAULT_MODES: Record<string, string> = { cash: 'cash', upi: 'bank', card: 'gateway', bank: 'bank', cheque: 'bank', online: 'gateway' };

export interface BookLine { a: string; p: number }
export type PostingKind = 'invoice' | 'credit_note' | 'debit_note' | 'refund' | 'payment' | 'expense' | 'purchase' | 'purchase_return' | 'supplier_payment' | 'payroll' | 'payroll_paid' | 'counter' | 'commission' | 'commission_paid' | 'entry';
export const POSTING_KINDS: Record<PostingKind, string> = { invoice: 'Bill', credit_note: 'Credit note', debit_note: 'Debit note', refund: 'Paid back', payment: 'Received', expense: 'Expense', purchase: 'Purchase bill', purchase_return: 'Goods sent back', supplier_payment: 'Supplier paid', payroll: 'Payroll', payroll_paid: 'Salaries paid', counter: 'Shop counter', commission: 'Commission', commission_paid: 'Commission paid', entry: 'Entry by hand' };
export interface Posting { key: string; day: string; kind: PostingKind; ref: string; text: string; ws: string | null; party?: string | null; link?: string; lines: BookLine[]; /** What the bank may write beside it. */ bankRef?: string | null; cheque?: boolean }

/** Leaves out zeros and joins lines of the same account. */
export function tidy(lines: BookLine[]): BookLine[] {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.a, (m.get(l.a) ?? 0) + l.p);
  return [...m].filter(([, p]) => p !== 0).map(([a, p]) => ({ a, p }));
}
export const outBy = (lines: BookLine[]) => lines.reduce((n, l) => n + l.p, 0);

/** Where money of a payment mode goes, which account an expense category is, and what the bank statement has shown to be elsewhere. */
export interface BookMap { mode: (mode: string) => string; category: (id: string) => string; moved: (key: string) => string | undefined }
type Head = Pick<Posting, 'key' | 'day' | 'ref' | 'ws'> & Partial<Pick<Posting, 'party' | 'link' | 'text' | 'bankRef'>>;
const post = (kind: PostingKind, h: Head, lines: BookLine[], cheque = false): Posting => ({ kind, text: '', ...h, lines: tidy(lines), ...(cheque ? { cheque } : {}) });
interface Taxed { taxable: number; gst: number; round: number; total: number }

export const postInvoice = (h: Head, v: Taxed) => post('invoice', h, [{ a: 'debtors', p: v.total }, { a: 'sales', p: -v.taxable }, { a: 'gst_out', p: -v.gst }, { a: 'rounding', p: -(v.total - v.taxable - v.gst) }]);
export function postNote(h: Head, kind: 'credit' | 'debit', v: Taxed) {
  const s = kind === 'credit' ? 1 : -1;
  return post(kind === 'credit' ? 'credit_note' : 'debit_note', h, [{ a: 'sales', p: s * v.taxable }, { a: 'gst_out', p: s * v.gst }, { a: 'rounding', p: s * (v.total - v.taxable - v.gst) }, { a: 'debtors', p: -s * v.total }]);
}
const money = (m: BookMap, key: string, mode: string) => m.moved(key) ?? m.mode(mode);
/** What the business pays by card or online leaves its bank account; only customers' payments come through the gateway. */
const paidFrom = (m: BookMap, key: string, mode: string) => money(m, key, mode === 'card' || mode === 'online' ? 'bank' : mode);
export const postRefund = (h: Head, m: BookMap, mode: string, paise: number) => post('refund', h, [{ a: 'debtors', p: paise }, { a: money(m, h.key, mode), p: -paise }], mode === 'cheque');
export const postPayment = (h: Head, m: BookMap, mode: string, paise: number, onBill: boolean) => post('payment', h, [{ a: money(m, h.key, mode), p: paise }, { a: onBill ? 'debtors' : 'customer_advance', p: -paise }], mode === 'cheque');
export const postExpense = (h: Head, m: BookMap, categoryId: string, mode: string, paise: number, gst: number) => post('expense', h, [{ a: m.category(categoryId), p: paise - gst }, { a: 'gst_in', p: gst }, { a: paidFrom(m, h.key, mode), p: -paise }], mode === 'cheque');
/** A purchase bill, or goods sent back with `sign` -1. Under reverse charge the supplier gets no GST: it is owed to the government. */
export function postPurchase(h: Head, v: Taxed, o: { claimable: boolean; reverse: boolean }, sign: 1 | -1 = 1) {
  const owed = v.taxable + (o.reverse ? 0 : v.gst);
  return post(sign > 0 ? 'purchase' : 'purchase_return', h, [
    { a: 'purchases', p: sign * (v.taxable + (o.claimable ? 0 : v.gst)) }, { a: 'gst_in', p: sign * (o.claimable ? v.gst : 0) }, { a: 'gst_reverse', p: sign * (o.reverse ? -v.gst : 0) }, { a: 'rounding', p: sign * (v.total - owed) }, { a: 'suppliers', p: -sign * v.total },
  ]);
}
export function postSupplierPayment(h: Head, m: BookMap, kind: 'paid' | 'refund', mode: string, paise: number, tds: number) {
  const s = kind === 'paid' ? 1 : -1;
  return post('supplier_payment', h, [{ a: 'suppliers', p: s * (paise + tds) }, { a: 'tds_suppliers', p: -s * tds }, { a: paidFrom(m, h.key, mode), p: -s * paise }], mode === 'cheque');
}
/** One month's payroll. `dues` are PF, ESI, professional tax and TDS taken from the salaries; `less` is what else was taken off (e.g. an advance). */
export const postPayroll = (h: Head, v: { gross: number; dues: number; less: number; net: number; employer: number }) => post('payroll', h, [{ a: 'salaries', p: v.gross - v.less }, { a: 'employer_dues', p: v.employer }, { a: 'staff_dues', p: -(v.dues + v.employer) }, { a: 'salary_due', p: -(v.gross - v.less - v.dues) }]);
export const postPayrollPaid = (h: Head, m: BookMap, paise: number) => post('payroll_paid', h, [{ a: 'salary_due', p: paise }, { a: money(m, h.key, 'bank'), p: -paise }]);
export const postCounterMove = (h: Head, kind: 'in' | 'out', paise: number) => post('counter', h, [{ a: 'cash', p: kind === 'in' ? paise : -paise }, { a: 'counter_cash', p: kind === 'in' ? -paise : paise }]);
export const postCounterCount = (h: Head, differencePaise: number) => post('counter', h, [{ a: 'cash', p: differencePaise }, { a: 'cash_short', p: -differencePaise }]);
export const postCommission = (h: Head, paise: number) => post('commission', h, [{ a: 'commission', p: paise }, { a: 'commission_due', p: -paise }]);
export const postCommissionPaid = (h: Head, m: BookMap, paise: number) => post('commission_paid', h, [{ a: 'commission_due', p: paise }, { a: money(m, h.key, 'bank'), p: -paise }]);

// ── Entries by hand ──

export const ENTRY_KINDS = { in: 'Money came in', out: 'Money went out', move: 'Moved between own accounts', journal: 'Journal entry', stock: 'Value of the stock', opening: 'Opening balances' } as const;
export type EntryKind = keyof typeof ENTRY_KINDS;
export const BOOK_LIMITS = { lines: 60, accounts: 200, bankLines: 5000, maxPaise: 1_000_000_000_000 } as const;
/** Accounts a person must not write to: one is worked out, and customers and suppliers are only right with a bill or payment beside them. */
export const NOT_BY_HAND: string[] = ['earlier'];

/** The value of the stock was counted on some days. Between two of them the difference went through the profit. */
export function stockPostings(counts: { key: string; day: string; ref: string; text: string; paise: number }[], before = 0): Posting[] {
  let last = before;
  return [...counts].sort((a, b) => a.day.localeCompare(b.day)).map(({ paise, ...c }) => { const p = paise - last; last = paise; return post('entry', { ...c, ws: null }, [{ a: 'stock', p }, { a: 'stock_change', p: -p }]); }).filter((x) => x.lines.length);
}

// ── Reports ──

export type Balances = Map<string, number>;
export function balancesOf(list: Posting[], from: string | null, to: string, start: Balances = new Map()): Balances {
  const out: Balances = new Map(start);
  for (const x of list) if ((from === null || x.day >= from) && x.day <= to) for (const l of x.lines) out.set(l.a, (out.get(l.a) ?? 0) + l.p);
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}
export interface ReportRow { code: string; name: string; paise: number }
export interface ReportPart { group: BookGroup; label: string; paise: number; rows: ReportRow[] }
/** The groups of one side, each with its accounts. Amounts are positive on their natural side. */
function parts(b: Balances, accounts: Map<string, BookAccount>, side: BookSide): ReportPart[] {
  const s = side === 'asset' || side === 'expense' ? 1 : -1;
  return BOOK_GROUP_KEYS.filter((g) => BOOK_GROUPS[g].side === side).map((group) => {
    const rows = [...b].filter(([a]) => accounts.get(a)?.group === group).map(([code, p]) => ({ code, name: accounts.get(code)!.name, paise: s * p })).sort((x, y) => Math.abs(y.paise) - Math.abs(x.paise));
    return { group, label: BOOK_GROUPS[group].label, paise: rows.reduce((n, r) => n + r.paise, 0), rows };
  }).filter((x) => x.rows.length);
}
const total = (p: ReportPart[]) => p.reduce((n, x) => n + x.paise, 0);
export interface ProfitLoss { income: ReportPart[]; expense: ReportPart[]; incomePaise: number; expensePaise: number; grossPaise: number; profitPaise: number }
export function profitLoss(period: Balances, accounts: Map<string, BookAccount>): ProfitLoss {
  const income = parts(period, accounts, 'income'), expense = parts(period, accounts, 'expense'), of = (l: ReportPart[], g: BookGroup) => l.find((x) => x.group === g)?.paise ?? 0;
  const incomePaise = total(income), expensePaise = total(expense);
  return { income, expense, incomePaise, expensePaise, grossPaise: of(income, 'sales') - of(expense, 'purchases'), profitPaise: incomePaise - expensePaise };
}
export interface BalanceSheet { assets: ReportPart[]; liabilities: ReportPart[]; assetsPaise: number; liabilitiesPaise: number; profitPaise: number }
/** What the business has and owes on a day. `all`: every balance up to that day; `year`: those of its financial year only. */
export function balanceSheet(all: Balances, year: Balances, accounts: Map<string, BookAccount>): BalanceSheet {
  const profit = (b: Balances) => -[...b].filter(([a]) => isProfit(accounts.get(a)!.group)).reduce((n, [, p]) => n + p, 0);
  const now = profit(year), before = profit(all) - now, b: Balances = new Map([...all].filter(([a]) => !isProfit(accounts.get(a)!.group)));
  if (before) b.set('earlier', (b.get('earlier') ?? 0) - before);
  const assets = parts(b, accounts, 'asset'), liabilities = parts(b, accounts, 'liability');
  if (now) {
    const row = { code: 'profit', name: 'Profit of this year', paise: now }, cap = liabilities.find((x) => x.group === 'capital');
    if (cap) { cap.rows.push(row); cap.paise += now; } else liabilities.unshift({ group: 'capital', label: BOOK_GROUPS.capital.label, paise: now, rows: [row] });
  }
  return { assets, liabilities, assetsPaise: total(assets), liabilitiesPaise: total(liabilities), profitPaise: now };
}
/** Balances carried into the next year: what was earned becomes "Profit of earlier years". */
export function carryOver(all: Balances, accounts: Map<string, BookAccount>): Balances {
  const out: Balances = new Map();
  for (const [a, p] of all) { const to = isProfit(accounts.get(a)!.group) ? 'earlier' : a; out.set(to, (out.get(to) ?? 0) + p); }
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}
export interface LedgerRow { key: string; day: string; kind: PostingKind; ref: string; text: string; party: string | null; link: string | null; paise: number; balancePaise: number; other: string[] }
export function ledger(list: Posting[], account: string, from: string, to: string, start = 0): { openingPaise: number; closingPaise: number; rows: LedgerRow[] } {
  const mine = list.filter((x) => x.day <= to && x.lines.some((l) => l.a === account)).sort(byDay);
  let bal = start; const rows: LedgerRow[] = []; let openingPaise = start;
  for (const x of mine) {
    const paise = x.lines.filter((l) => l.a === account).reduce((n, l) => n + l.p, 0);
    bal += paise;
    if (x.day < from) { openingPaise = bal; continue; }
    rows.push({ key: x.key, day: x.day, kind: x.kind, ref: x.ref, text: x.text, party: x.party ?? null, link: x.link ?? null, paise, balancePaise: bal, other: x.lines.filter((l) => l.a !== account && Math.sign(l.p) !== Math.sign(paise)).map((l) => l.a) });
  }
  return { openingPaise, closingPaise: bal, rows };
}
export const byDay = (a: Posting, b: Posting) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key);
/** First day of the financial year a day belongs to. */
export const fyStart = (day: string) => `${Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) >= 4 ? 0 : 1)}-04-01`;
export const dayBefore = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
