import { describe, expect, it } from 'vitest';
import { addDays, isDay } from './attendance';
import { countMarks, feeApplies, feeDueOn, feeReminderStage, fillParentBlanks, inBatchOn, isClassDay, isMonth, nextClass, parentEmail } from './batches';

const b = { days: [1, 3], startsOn: '2026-12-01', endsOn: '2027-01-31' };

describe('batches', () => {
  it('knows class days and the next class', () => {
    expect(isClassDay(b, '2026-12-23')).toBe(true); // Wednesday
    expect(isClassDay(b, '2026-12-24')).toBe(false);
    expect(isClassDay(b, '2026-11-30')).toBe(false); // Monday before the start
    expect(nextClass(b, '2026-12-24')).toBe('2026-12-28');
    expect(nextClass(b, '2026-01-01')).toBe('2026-12-02');
    expect(nextClass(b, '2027-01-30')).toBeNull();
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect([isDay('2026-02-30'), isDay('2026-02-28'), isMonth('2026-13'), isMonth('2026-12')]).toEqual([false, true, false, true]);
  });
  it('leaves out the day a student left', () => {
    const s = { joinedOn: '2026-12-05', leftOn: '2026-12-20' };
    expect(['2026-12-04', '2026-12-05', '2026-12-19', '2026-12-20'].map((d) => inBatchOn(s, d))).toEqual([false, true, true, false]);
  });
  it('counts late as present and leaves leave out', () => {
    expect(countMarks(['present', 'late', 'absent', 'leave'])).toEqual({ present: 1, late: 1, absent: 1, leave: 1, percent: 67 });
    expect(countMarks(['leave']).percent).toBeNull();
  });
  it('bills months the student was there', () => {
    const s = { joinedOn: '2026-12-15', leftOn: null as string | null };
    expect(['2026-11', '2026-12', '2027-01', '2027-02'].map((m) => feeApplies(b, s, m))).toEqual([false, true, true, false]);
    expect(feeApplies(b, { ...s, leftOn: '2027-01-01' }, '2027-01')).toBe(false);
    expect(feeDueOn('2026-12', 5, '2026-12-24')).toBe('2026-12-24');
    expect(feeDueOn('2027-01', 5, '2026-12-24')).toBe('2027-01-05');
  });
  it('reminds before the due date and once when late', () => {
    expect(['2027-01-01', '2027-01-02', '2027-01-05', '2027-01-06', '2027-01-08', '2027-02-05'].map((d) => feeReminderStage('2027-01-05', d))).toEqual([null, 'soon', 'soon', null, 'late', null]);
  });
  it('fills messages safely', () => {
    expect(fillParentBlanks(['student', 'message', 'date'], { student: 'Asha', message: 'No class\n\ton Friday' })).toEqual(['Asha', 'No class on Friday', '-']);
    const m = parentEmail('fee', { student: 'Asha', parent: 'Mr Rao', batch: 'Morning', amount: '₹2,360', due: '5 Jan 2027', organization: 'ABC', link: 'https://pay.example/x' });
    expect(m.subject).toBe('Fee for Asha: ₹2,360 due 5 Jan 2027');
    expect(m.body).toContain('https://pay.example/x');
    expect(parentEmail('notice', { student: 'Asha', message: 'Hi' }, 'Holiday\r\nBcc: x').subject).toBe('Holiday Bcc: x');
  });
});
