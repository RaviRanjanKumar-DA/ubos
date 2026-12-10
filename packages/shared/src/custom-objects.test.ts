import { describe, expect, it } from 'vitest';
import { checkKey, cleanRecordData, displayValue, groupRecords, keyFromLabel, recordTitle, type CustomFieldDef } from './custom-objects';

const ID = '11111111-2222-4333-8444-555555555555';
const fields: CustomFieldDef[] = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  { key: 'size', label: 'Size', type: 'number' },
  { key: 'price', label: 'Price', type: 'amount' },
  { key: 'facing', label: 'Facing', type: 'select', options: ['East', 'West'] },
  { key: 'tags', label: 'Tags', type: 'multi_select', options: ['Corner', 'Park'] },
  { key: 'ready', label: 'Ready', type: 'checkbox' },
  { key: 'site', label: 'Site', type: 'url' },
  { key: 'buyer', label: 'Buyer', type: 'lead' },
  { key: 'old', label: 'Old', type: 'text', isArchived: true },
];

describe('custom objects', () => {
  it('makes and checks keys', () => {
    expect(keyFromLabel('Plot size (sq ft)')).toBe('plot_size_sq_ft');
    expect(keyFromLabel('2nd owner')).toBe('f_2nd_owner');
    expect(checkKey('plot_size')).toBeNull();
    expect(checkKey('Plot')).toMatch(/small letters/);
    expect(checkKey('owner')).toMatch(/reserved/);
  });
  it('cleans values by type and collects links', () => {
    const r = cleanRecordData(fields, { name: ' Plot 7 ', size: '1,200', price: '₹ 45,00,000.456', facing: 'East', tags: ['Park', 'Park'], ready: 'true', site: 'https://x.in/p', buyer: ID, junk: 1 });
    expect(r.errors).toEqual({});
    expect(r.data).toEqual({ name: 'Plot 7', size: 1200, price: 4500000.46, facing: 'East', tags: ['Park'], ready: true, site: 'https://x.in/p', buyer: ID });
    expect(r.links).toEqual([{ fieldKey: 'buyer', kind: 'lead', targetId: ID }]);
  });
  it('reports problems and keeps old values not sent', () => {
    const r = cleanRecordData(fields, { facing: 'North', site: 'javascript:alert(1)', buyer: 'x', size: 'big' }, { name: 'Kept', old: 'legacy' });
    expect(r.data.name).toBe('Kept');
    expect(r.data.old).toBe('legacy');
    expect(Object.keys(r.errors).sort()).toEqual(['buyer', 'facing', 'site', 'size']);
    expect(cleanRecordData(fields, {}).errors.name).toBe('Name is required');
  });
  it('titles, shows and groups records', () => {
    expect(recordTitle(fields, { name: 'Plot 7' })).toBe('Plot 7');
    expect(recordTitle(fields, {}, null, '#3')).toBe('#3');
    expect(displayValue(fields[2], 1500.5)).toBe('₹1,500.5');
    expect(displayValue(fields[7], ID, { [ID]: 'Ravi' })).toBe('Ravi');
    const rows = [
      { data: { facing: 'East', price: 10, tags: ['Park', 'Corner'] }, ownerId: 'a', createdAt: '2026-11-02T00:00:00Z' },
      { data: { facing: 'East', price: 5, tags: ['Park'] }, ownerId: 'b', createdAt: '2026-12-02T00:00:00Z' },
      { data: {}, ownerId: 'a', createdAt: '2026-12-05T00:00:00Z' },
    ];
    expect(groupRecords(rows, { kind: 'field', field: fields[3] }, 'price')).toEqual([{ key: 'East', count: 2, sum: 15 }, { key: '(empty)', count: 1, sum: 0 }]);
    expect(groupRecords(rows, { kind: 'field', field: fields[4] }).map((g) => [g.key, g.count])).toEqual([['Park', 2], ['(empty)', 1], ['Corner', 1]]);
    expect(groupRecords(rows, { kind: 'month' }).map((g) => g.key)).toEqual(['2026-11', '2026-12']);
  });
});
