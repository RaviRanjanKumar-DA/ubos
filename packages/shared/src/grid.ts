// Spreadsheet (grid) view of leads and customers: pasted text, cell values and grouping.
// Used by the web grid (instant feedback) and the API (authoritative checks).

import type { FieldDef, FieldValue } from './fields';
import { parseDateInput } from './csv';

export const GRID_MAX_EDITS = 500;
export const GRID_MAX_PASTE_ROWS = 500;

/**
 * Splits text copied from Excel / Google Sheets (tab-separated, rows by newline) into cells.
 * Quoted cells may hold tabs, newlines and doubled quotes, as spreadsheets write them. A trailing newline is ignored.
 */
export function parsePasted(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  let quoted = false;
  const src = text.replace(/\r\n?/g, '\n');
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (ch === '"') { quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Turns rows of cells back into text a spreadsheet understands (copy from the grid). */
export function toPasteText(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join('\t')).join('\n');
}

export interface PasteTarget { rowIndex: number; colIndex: number; text: string }

/**
 * Places a pasted block at a starting cell. Cells that fall on read-only columns are skipped (reported back),
 * rows past the end of the grid are returned separately as new rows.
 */
export function placePaste(
  block: string[][], start: { row: number; col: number }, size: { rows: number; cols: number }, editable: (col: number) => boolean,
): { cells: PasteTarget[]; skipped: number; extraRows: string[][] } {
  const cells: PasteTarget[] = [];
  const extraRows: string[][] = [];
  let skipped = 0;
  block.forEach((r, ri) => {
    const rowIndex = start.row + ri;
    if (rowIndex >= size.rows) { extraRows.push(r); return; }
    r.forEach((text, ci) => {
      const colIndex = start.col + ci;
      if (colIndex >= size.cols) { skipped++; return; }
      if (!editable(colIndex)) { skipped++; return; }
      cells.push({ rowIndex, colIndex, text });
    });
  });
  return { cells, skipped, extraRows };
}

const YES = ['yes', 'y', 'true', '1', 'haan', 'ha', 'हाँ'];
const NO = ['no', 'n', 'false', '0', 'nahi', 'नहीं'];

/**
 * Reads the text typed or pasted into a custom-field cell as that field's value.
 * Options match without case; multi-select splits on comma or semicolon; dates take DD/MM/YYYY or YYYY-MM-DD.
 * Returns an error message instead of a value when the text does not fit (the API checks again).
 */
export function cellToFieldValue(def: Pick<FieldDef, 'type' | 'options' | 'label'>, text: string): { value: FieldValue } | { error: string } {
  const t = text.trim();
  if (t === '') return { value: null };
  switch (def.type) {
    case 'number':
    case 'currency': {
      const n = Number(t.replace(/[₹,\s]/g, ''));
      return Number.isFinite(n) ? { value: n } : { error: `${def.label}: "${t}" is not a number` };
    }
    case 'checkbox': {
      const l = t.toLowerCase();
      if (YES.includes(l)) return { value: true };
      if (NO.includes(l)) return { value: false };
      return { error: `${def.label}: write Yes or No` };
    }
    case 'dropdown': {
      const o = def.options.find((x) => x.toLowerCase() === t.toLowerCase());
      return o ? { value: o } : { error: `${def.label}: "${t}" is not one of the choices` };
    }
    case 'multiselect': {
      const parts = t.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
      const out: string[] = [];
      for (const p of parts) {
        const o = def.options.find((x) => x.toLowerCase() === p.toLowerCase());
        if (!o) return { error: `${def.label}: "${p}" is not one of the choices` };
        if (!out.includes(o)) out.push(o);
      }
      return { value: out };
    }
    case 'date': {
      const d = parseDateInput(t);
      return d ? { value: d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) } : { error: `${def.label}: date not understood (use DD/MM/YYYY)` };
    }
    default:
      return { value: t };
  }
}

/** Matches typed text to one option of a pick-list column (by value or label, without case). */
export function matchOption(options: { value: string; label: string }[], text: string): string | null | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  return options.find((o) => o.value.toLowerCase() === t || o.label.toLowerCase() === t)?.value;
}

/** Groups rows by the text of one column, keeping first-seen order; blanks go last as "(blank)". */
export function groupRows<T>(rows: T[], key: (r: T) => string | null | undefined): { group: string; rows: T[] }[] {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const k = (key(r) ?? '').toString().trim() || '(blank)';
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(r);
  }
  const groups = [...map.entries()].map(([group, rs]) => ({ group, rows: rs }));
  return [...groups.filter((g) => g.group !== '(blank)'), ...groups.filter((g) => g.group === '(blank)')];
}

/** Saved grid layout: which columns, in what order, how many are frozen on the left, grouping and widths. */
export interface GridLayout { frozen: number; groupBy: string | null; widths: Record<string, number> }
export function cleanGridLayout(input: unknown, columns: string[]): GridLayout {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const frozen = Math.max(0, Math.min(5, Math.floor(Number(o.frozen) || 0), columns.length));
  const groupBy = typeof o.groupBy === 'string' && columns.includes(o.groupBy) ? o.groupBy : null;
  const widths: Record<string, number> = {};
  for (const [k, v] of Object.entries((o.widths && typeof o.widths === 'object' ? o.widths : {}) as Record<string, unknown>)) {
    const n = Math.round(Number(v));
    if (columns.includes(k) && n >= 60 && n <= 600) widths[k] = n;
  }
  return { frozen, groupBy, widths };
}
