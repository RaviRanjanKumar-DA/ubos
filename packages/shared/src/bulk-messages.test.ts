import { describe, expect, it } from 'vitest';
import { bulkHours, fillOne, nextAllowed, nextRepeat, readPeople, waCost, waProblem } from './bulk-messages';
const ist = (s: string) => new Date(`${s}:00+05:30`);

describe('pasted people', () => {
  it('reads one number a line, a comma list and a CSV with columns', () => {
    expect(readPeople('9812345678\n+91 98123 45679\n098123 45680', 'whatsapp').people.map((p) => p.address)).toEqual(['+919812345678', '+919812345679', '+919812345680']);
    expect(readPeople('9812345678, 9812345679,9812345678', 'sms')).toMatchObject({ twice: 1, invalid: 0 });
    const r = readPeople('Name,Mobile No,Due Amount\nAsha Rao,9812345678,₹500\nBad,12,1', 'whatsapp');
    expect(r).toMatchObject({ invalid: 1, columns: ['name', 'due_amount'], people: [{ address: '+919812345678', name: 'Asha Rao', data: { 'col:due_amount': '₹500' } }] });
    expect(readPeople('Asha,9812345678\nRavi,9812345679', 'sms').people.map((p) => p.name)).toEqual(['Asha', 'Ravi']);
  });
  it('takes emails for email, and refuses landlines and rubbish', () => {
    expect(readPeople('A@B.co\nx@y\n9812345678', 'email')).toMatchObject({ invalid: 2, people: [{ address: 'a@b.co' }] });
    expect(readPeople('1123456789\nhello', 'whatsapp').invalid).toBe(2);
  });
});
describe('times', () => {
  it('holds marketing until 10 am', () => {
    const h = bulkHours('marketing', false);
    expect(nextAllowed(ist('2027-01-05T21:30'), h)).toEqual(ist('2027-01-06T10:00'));
    expect(nextAllowed(ist('2027-01-05T03:00'), h)).toEqual(ist('2027-01-05T10:00'));
    expect(nextAllowed(ist('2027-01-05T15:00'), h)).toEqual(ist('2027-01-05T15:00'));
    expect(bulkHours('class', false)).toBeNull();
  });
  it('repeats, also on the 31st', () => {
    const f = ist('2027-01-31T09:00');
    expect(nextRepeat(f, 'monthly', f)).toEqual(ist('2027-02-28T09:00'));
    expect(nextRepeat(f, 'monthly', ist('2027-02-28T09:00'))).toEqual(ist('2027-03-31T09:00'));
    expect(nextRepeat(f, 'weekly', ist('2027-02-20T09:00'))).toEqual(ist('2027-02-21T09:00'));
    expect(nextRepeat(f, 'daily', f)).toEqual(ist('2027-02-01T09:00'));
    expect(nextRepeat(f, 'none', f)).toBeNull();
  });
});
it('fills, sorts errors and counts cost', () => {
  expect(fillOne('first_name', { name: 'Asha Rao' })).toBe('Asha');
  expect(fillOne('text:Hi', {})).toBe('Hi');
  expect(fillOne('city', {})).toBe('');
  expect(waProblem(130429, 0).kind).toBe('later');
  expect(waProblem(190, 0).kind).toBe('stop');
  expect(waProblem(131049, 0).kind).toBe('person');
  expect(waProblem(131050, 0).kind).toBe('opted_out');
  expect(waProblem(131000, 1).kind).toBe('person');
  expect(waCost('marketing', 1000)).toBe(1018.46);
});
