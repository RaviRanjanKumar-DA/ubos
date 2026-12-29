// Bank statements (8.34): reading the files of Indian banks, and finding the payment a line belongs to.
import { parseCsv } from './csv';

export interface StatementLine { day: string; text: string; ref: string | null; /** + came in, - went out */ paise: number; balancePaise: number | null }
const clean = (s: string) => s.toLowerCase().replace(/\((inr|rs\.?|₹)\s*\)/g, '').replace(/[^a-z/ ]/g, ' ').replace(/\s+/g, ' ').trim();
const COLS = {
  day: /^(txn|transaction|tran|trans|posting|post)? ?date$|^date$/, valueDay: /^value (date|dt)$/, text: /narration|description|particulars|remarks|details/, ref: /chq|cheque|ref|utr|instrument/,
  out: /withdraw|^debit|^dr$|paid out|^debits?/, in: /deposit|^credit|^cr$|paid in|^credits?/, amount: /^(transaction |txn )?amount$/, type: /^(dr ?\/ ?cr|cr ?\/ ?dr|type|debit ?\/ ?credit|transaction type)$/, balance: /balance/,
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Day first, as Indian banks write it. */
export function readDay(s: string): string | null {
  const x = s.trim().split(/[ T]\d{1,2}:/)[0].trim(), iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(x), m = /^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3,9})[-/. ,]+(\d{2}|\d{4})$/.exec(x);
  const [y, mo, d] = iso ? [iso[1], iso[2], iso[3]] : m ? [m[3], m[2], m[1]] : [];
  if (!y) return null;
  const month = /^\d/.test(mo!) ? Number(mo) : MONTHS.indexOf(mo!.slice(0, 3).toLowerCase()) + 1, year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const out = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`, t = Date.parse(out);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== out ? null : out;
}
/** "1,23,456.70 Cr" → 12345670. Empty, "-" and words → null. */
export function readPaise(s: string): number | null {
  const m = /^([-+(]?)\s*(?:₹|rs\.?|inr)?\s*([-+]?)([\d,]+(?:\.\d+)?|\.\d+)\)?\s*(cr|dr)?\.?$/i.exec(s.trim());
  if (!m) return null;
  const n = Math.round(Number(m[3].replace(/,/g, '')) * 100);
  return Number.isSafeInteger(n) ? (m[1] === '-' || m[1] === '(' || m[2] === '-' || m[4]?.toLowerCase() === 'dr' ? -n : n) : null;
}
export type StatementProblem = 'EMPTY' | 'NO_HEADER' | 'NO_LINES';
export function readStatement(input: string | string[][]): { lines: StatementLine[]; skipped: number } | { problem: StatementProblem } {
  // Lines above the table often have fewer columns, so the separator is looked for in the whole file.
  const rows = typeof input === 'string' ? split(input) : input.map((r) => r.map((c) => String(c ?? '').trim()));
  if (!rows.length) return { problem: 'EMPTY' };
  let head = -1, at: Partial<Record<keyof typeof COLS, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 60) && head < 0; i++) {
    const c = rows[i].map(clean), find = (k: keyof typeof COLS, not: (number | undefined)[] = []) => { const n = c.findIndex((x, j) => COLS[k].test(x) && !not.includes(j)); return n < 0 ? undefined : n; };
    const type = find('type'), day = find('day') ?? find('valueDay'), balance = find('balance'), out = find('out', [type, balance]), inn = find('in', [type, balance]), amount = find('amount'), text = find('text', [type]);
    if (day !== undefined && ((out !== undefined && inn !== undefined && out !== inn) || amount !== undefined)) { head = i; at = { day, text, ref: find('ref', [text]), out, in: inn, amount, type, balance }; }
  }
  if (head < 0) return { problem: 'NO_HEADER' };
  const lines: StatementLine[] = []; let skipped = 0;
  const cell = (r: string[], k: keyof typeof COLS) => (at[k] === undefined ? '' : r[at[k]!] ?? '');
  for (const r of rows.slice(head + 1)) {
    const day = readDay(cell(r, 'day'));
    if (!day) { // a long narration goes on in the next row
      const last = lines[lines.length - 1], more = cell(r, 'text');
      if (last && more && !r.some((c, i) => i !== at.text && c)) last.text = `${last.text} ${more}`.slice(0, 500);
      continue;
    }
    let paise: number | null;
    if (at.out !== undefined && at.in !== undefined) { const o = Math.abs(readPaise(cell(r, 'out')) ?? 0), i = Math.abs(readPaise(cell(r, 'in')) ?? 0); paise = i - o; }
    else { const raw = readPaise(cell(r, 'amount')), type = clean(cell(r, 'type')); paise = raw === null ? null : /^d/.test(type) ? -Math.abs(raw) : /^c/.test(type) ? Math.abs(raw) : raw; }
    if (!paise) { skipped++; continue; }
    lines.push({ day, text: cell(r, 'text').replace(/\s+/g, ' ').slice(0, 500), ref: cell(r, 'ref').replace(/^0+$|^-$/, '').slice(0, 80) || null, paise, balancePaise: readPaise(cell(r, 'balance')) });
  }
  if (!lines.length) return { problem: 'NO_LINES' };
  // Some banks write the newest line first.
  if (lines.length > 1 && lines[0].day > lines[lines.length - 1].day) lines.reverse();
  return { lines, skipped };
}
function split(text: string): string[][] {
  const all = text.replace(/^\uFEFF/, '').split(/\r?\n/), n = (d: string) => all.filter((l) => l.split(d).length > 3).length, best = [',', '\t', ';', '|'].sort((a, b) => n(b) - n(a))[0];
  // parseCsv takes the separator from the first line, so it is given one that has it.
  if (best === '|') return all.map((l) => l.split('|').map((c) => c.trim())).filter((r) => r.some(Boolean));
  return parseCsv(`${['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join(best)}\n${text.replace(/^\uFEFF/, '')}`).slice(1);
}
/** The same line in two files is one line; two equal lines in one file are two. */
export function lineKeys(lines: StatementLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => { const k = [l.day, l.paise, l.balancePaise ?? '', l.text.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 120)].join('|'), n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}|${n}`; });
}

export interface MoneyLeg { key: string; day: string; paise: number; text: string; party: string | null; ref: string; bankRef: string | null; cheque: boolean; account: string }
export interface Suggestion { key: string; score: number; days: number }
const gap = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Payments of exactly this amount near this day, the most likely first. A score of 100 and more means the reference is the same. */
export function suggest(line: Pick<StatementLine, 'day' | 'paise' | 'text' | 'ref'>, legs: MoneyLeg[], account: string): Suggestion[] {
  const text = flat(`${line.text} ${line.ref ?? ''}`), words = new Set(line.text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3));
  return legs.filter((l) => l.paise === line.paise).map((l) => {
    const days = gap(line.day, l.day), far = Math.abs(days), ref = flat(l.bankRef ?? ''), same = ref.length >= 6 && text.includes(ref);
    if (!same && (far > (l.cheque ? 90 : 10) || days < -5)) return null;
    const named = (l.party ?? '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && words.has(w)).length;
    return { key: l.key, days: far, score: (same ? 100 : 0) + Math.min(named, 2) * 20 + Math.max(0, 20 - far * 2) + (l.account === account ? 5 : 0) };
  }).filter((x): x is Suggestion => !!x).sort((a, b) => b.score - a.score || a.days - b.days).slice(0, 5);
}
/** Lines that can be ticked off without asking: the reference is the same, or nothing else fits on either side. */
export function sureMatches(lines: (StatementLine & { id: string })[], legs: MoneyLeg[], account: string): { id: string; key: string }[] {
  const all = lines.map((l) => ({ id: l.id, s: suggest(l, legs, account) })), wanted = new Map<string, number>(), used = new Set<string>();
  for (const x of all) for (const s of x.s) wanted.set(s.key, (wanted.get(s.key) ?? 0) + 1);
  const out: { id: string; key: string }[] = [], take = (id: string, key: string) => { if (!used.has(key)) { used.add(key); out.push({ id, key }); } };
  for (const { id, s } of all) if (s[0]?.score >= 100 && !(s[1]?.score >= 100)) take(id, s[0].key);
  for (const { id, s } of all) if (s.length === 1 && s[0].score < 100 && s[0].days <= 3 && wanted.get(s[0].key) === 1) take(id, s[0].key);
  return out;
}
/** What stays the same in a line's text from month to month, to remember where it was put last time. */
export const lineTopic = (text: string) => text.toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2).slice(0, 5).join(' ');
export const isGateway = (text: string) => /razorpay|cashfree|payu|phonepe|paytm|ccavenue|billdesk|stripe|instamojo|easebuzz/i.test(text);
