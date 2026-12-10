import { describe, expect, it } from 'vitest';
import { cellToFieldValue, cleanGridLayout, groupRows, matchOption, parsePasted, placePaste, toPasteText } from './grid';

describe('grid', () => {
  it('reads text pasted from a spreadsheet, quoted cells included, and writes it back', () => {
    expect(parsePasted('a\tb\nc\td\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parsePasted('"x\ty"\t"he said ""hi"""\r\n"two\nlines"\t')).toEqual([['x\ty', 'he said "hi"'], ['two\nlines', '']]);
    expect(parsePasted('single')).toEqual([['single']]);
    const rows = [['a\tb', 'q"', null], [1, '', 'z']];
    expect(parsePasted(toPasteText(rows))).toEqual([['a\tb', 'q"', ''], ['1', '', 'z']]);
  });
  it('places a pasted block: read-only and out-of-grid cells skipped, extra rows returned as new rows', () => {
    const r = placePaste([['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']], { row: 1, col: 0 }, { rows: 3, cols: 2 }, (c) => c !== 1);
    expect(r.cells).toEqual([{ rowIndex: 1, colIndex: 0, text: '1' }, { rowIndex: 2, colIndex: 0, text: '4' }]);
    expect(r.skipped).toBe(4);
    expect(r.extraRows).toEqual([['7', '8', '9']]);
  });
  it('turns cell text into field values per type', () => {
    expect(cellToFieldValue({ type: 'currency', options: [], label: 'Budget' }, '₹1,50,000')).toEqual({ value: 150000 });
    expect(cellToFieldValue({ type: 'number', options: [], label: 'N' }, 'abc')).toHaveProperty('error');
    expect(cellToFieldValue({ type: 'checkbox', options: [], label: 'OK' }, 'Haan')).toEqual({ value: true });
    expect(cellToFieldValue({ type: 'dropdown', options: ['Residential', 'Commercial'], label: 'T' }, 'commercial')).toEqual({ value: 'Commercial' });
    expect(cellToFieldValue({ type: 'multiselect', options: ['Logo', 'Website'], label: 'S' }, 'website; logo, Logo')).toEqual({ value: ['Website', 'Logo'] });
    expect(cellToFieldValue({ type: 'multiselect', options: ['Logo'], label: 'S' }, 'Logo, App')).toEqual({ error: 'S: "App" is not one of the choices' });
    expect(cellToFieldValue({ type: 'date', options: [], label: 'D' }, '05/12/2026')).toEqual({ value: '2026-12-05' });
    expect(cellToFieldValue({ type: 'text', options: [], label: 'X' }, '  ')).toEqual({ value: null });
  });
  it('matches options, groups rows with blanks last, and cleans a saved layout', () => {
    expect(matchOption([{ value: 'hot', label: 'Hot' }], 'HOT')).toBe('hot');
    expect(matchOption([{ value: 'hot', label: 'Hot' }], 'cold')).toBeUndefined();
    expect(matchOption([], ' ')).toBeNull();
    const g = groupRows([{ c: '' }, { c: 'Pune' }, { c: 'Delhi' }, { c: 'Pune' }], (r) => r.c);
    expect(g.map((x) => [x.group, x.rows.length])).toEqual([['Pune', 2], ['Delhi', 1], ['(blank)', 1]]);
    expect(cleanGridLayout({ frozen: 9, groupBy: 'nope', widths: { name: 200, city: 5, x: 100 } }, ['name', 'city'])).toEqual({ frozen: 2, groupBy: null, widths: { name: 200 } });
    expect(cleanGridLayout(null, ['name'])).toEqual({ frozen: 0, groupBy: null, widths: {} });
  });
});
