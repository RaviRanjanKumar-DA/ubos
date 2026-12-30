import type { BalanceSheet, BookAccount, BookGroup, BookLine, EntryKind, LedgerRow, PostingKind, ProfitLoss } from '@ubos/shared';
import { BOOK_GROUP_KEYS, BOOK_GROUPS, fyStart } from '@ubos/shared';
import { api } from './api';
import { t } from './i18n';
import { inr } from './money';

/** The books (8.34): the API path, what comes back, and what the tabs share. */
export const BOOKS = '/api/v1/books';
export const books = <T>(path: string, method = 'GET', body?: unknown) => api<T>(BOOKS + path, { method, ...(body === undefined ? {} : { body }) });

export type Account = BookAccount & { paise: number };
export interface BooksOpen {
  started: true; mayManage: boolean; today: string; startsOn: string; modes: Record<string, string>; categories: { id: string; name: string; account: string }[]; payroll: boolean;
  accounts: Account[]; closes: { id: string; closesOn: string; createdAt: string }[]; closedOn: string | null; canClose: string | null; hasOpening: boolean; entries: number;
}
export type BooksHome = { started: false; mayManage: boolean; today: string; startsOn: string } | BooksOpen;
export interface Period { from: string; to: string }
export interface TrialRow { code: string; name: string; group: BookGroup; openingPaise: number; debitPaise: number; creditPaise: number; closingPaise: number }
export interface Report extends Period { sheet: BalanceSheet; pl: ProfitLoss; trial: TrialRow[] }
export interface Ledger extends Period { account: BookAccount; openingPaise: number; closingPaise: number; rows: LedgerRow[]; more: boolean }
export interface DayRow { key: string; day: string; kind: PostingKind; ref: string; text: string; party: string | null; link: string | null; lines: { code: string; name: string; paise: number }[] }
export interface Entry { id: string; number: string; day: string; kind: EntryKind; note: string; lines: BookLine[]; stockPaise: number | null; fromBank: boolean; isVoided: boolean; voidReason: string | null; voidedBy: string | null; createdBy: string | null; createdAt: string }
export interface Leg { key: string; day: string; paise: number; text: string; party: string | null; ref: string; account?: string }
export interface StatementRow { id: string; day: string; text: string; ref: string | null; paise: number; balancePaise: number | null; status: 'open' | 'done' | 'ignored'; suggestions?: (Leg & { sure: boolean })[]; habit?: string | null; matches?: (Leg & { gone: boolean })[] }
export interface BankSummary { firstDay: string; lastDay: string; bankPaise: number | null; booksPaise: number; notInBankPaise: number; notInBankCount: number; notInBank: Leg[]; notInBooksPaise: number; notInBooksCount: number; differencePaise: number | null }
export interface BankList { count: Partial<Record<'open' | 'done' | 'ignored', number>>; pages: number; rows: StatementRow[]; summary: BankSummary | null }
export interface Check { key: 'opening' | 'negative' | 'advance' | 'bank' | 'stock' | 'salaries' | 'close' | 'changed'; paise?: number; count?: number; name?: string; day?: string }
export interface Years { closes: { id: string; closesOn: string; createdAt: string; createdBy: string | null; reopenedAt: string | null; reopenedBy: string | null; changed: { name: string; thenPaise: number; nowPaise: number }[] }[]; next: { closesOn: string; ready: false } | { closesOn: string; ready: true; profitPaise: number; openLines: number; stockWritten: boolean; hasStock: boolean; hasOpening: boolean } }

/** Books are kept to the paisa. */
export const amount = (paise: number) => inr(paise, 2);
/** How accountants write a balance: ₹500.00 Dr. */
export const drCr = (paise: number) => (paise ? `${amount(Math.abs(paise))} ${paise > 0 ? t('Dr') : t('Cr')}` : amount(0));
export const dayText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const yearName = (closesOn: string) => `${Number(closesOn.slice(0, 4)) - 1}-${closesOn.slice(2, 4)}`;

const shift = (day: string, months: number) => { const [y, m] = day.split('-').map(Number), n = y * 12 + m - 1 + months; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}-01`; };
const before = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
/** The times people look at most. */
export function periods(today: string): [string, string, Period][] {
  const fy = fyStart(today), last = shift(fy, -12), month = `${today.slice(0, 7)}-01`, quarter = shift(month, -((Number(month.slice(5, 7)) - 1) % 3));
  return [['year', t('This financial year'), { from: fy, to: today }], ['lastYear', t('Last financial year'), { from: last, to: before(fy) }], ['month', t('This month'), { from: month, to: today }], ['lastMonth', t('Last month'), { from: shift(month, -1), to: before(month) }], ['quarter', t('This quarter'), { from: quarter, to: today }], ['lastQuarter', t('Last quarter'), { from: shift(quarter, -3), to: before(quarter) }]];
}
/** Accounts for a list to choose from, sorted by their group. */
export function accountOptions(accounts: Account[], allow: (a: Account) => boolean = () => true): { label: string; items: [string, string][] }[] {
  return BOOK_GROUP_KEYS.map((g) => ({ label: t(BOOK_GROUPS[g].label), items: accounts.filter((a) => a.group === g && !a.archived && allow(a)).map((a): [string, string] => [a.code, accountName(a)]) })).filter((g) => g.items.length);
}
export const accountName = (a: Pick<BookAccount, 'name' | 'last4' | 'own'>) => `${a.own ? a.name : t(a.name)}${a.last4 ? ` (${a.last4})` : ''}`;

/** The text of a statement file. Excel files are turned into text here, so the server reads only one kind of file. */
export async function statementText(file: File): Promise<string> {
  const start = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (start[0] === 0x25 && start[1] === 0x50) throw new Error(t('This is a PDF. Download the statement as Excel or CSV from your bank.'));
  if (start[0] === 0xd0 && start[1] === 0xcf) throw new Error(t('This is an old Excel file (.xls). Open it in Excel or Google Sheets, save it as CSV or .xlsx, and choose that file.'));
  if (start[0] !== 0x50 || start[1] !== 0x4b) return file.text();
  const { default: read } = await import('read-excel-file'), rows = await read(file).catch(() => { throw new Error(t('This Excel file could not be read. Open it in Excel or Google Sheets, save it as CSV, and choose that file.')); });
  return rows.map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? '').replace(/[\t\r\n"]+/g, ' '))).join('\t')).join('\n');
}
