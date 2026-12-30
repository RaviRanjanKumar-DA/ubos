import { describe, expect, it } from 'vitest';
import { lineKeys, lineTopic, readDay, readPaise, readStatement, suggest, sureMatches, type MoneyLeg } from './bank';

const HDFC = `HDFC BANK LTD,,,,,,
Account No :,50100012345678,,,,,
,,,,,,
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
********,**********,*****,****,*****,****,***
01/04/26,UPI-MEERA SHAH-MEERA@OKHDFC-609112345678-PAYMENT,0000609112345678,01/04/26,,"1,18,000.00","2,18,000.00"
03/04/26,ACH D- RENT APRIL,0000000000000000,03/04/26,"25,000.00",,"1,93,000.00"
,CONTINUED TEXT,,,,,
03/04/26,"CHG, SMS",,03/04/26,17.70,0.00,"1,92,982.30"
STATEMENT SUMMARY,,,,,,`;
const SBI = 'Txn Date\tValue Date\tDescription\tRef No./Cheque No.\t        Debit\tCredit\tBalance\n2 Apr 2026\t2 Apr 2026\tTO TRANSFER-NEFT\tSBIN12345\t500.00\t \t1,500.00\n1 Apr 2026\t1 Apr 2026\tBY CASH\t \t \t2,000.00\t2,000.00';
const TYPED = 'Sl. No.,Date,Description,Amount,Dr / Cr,Balance\n1,02-04-2026,NEFT IN,1000.00,CR,3000.00\n2,03-04-2026,ATM,400.00,DR,2600.00';

const ok = (x: ReturnType<typeof readStatement>) => { if ('problem' in x) throw new Error(x.problem); return x.lines; };
describe('statements', () => {
  it('reads two columns, with text above, stars and a text that goes on', () => {
    const l = ok(readStatement(HDFC));
    expect(l.map((x) => [x.day, x.paise, x.balancePaise])).toEqual([['2026-04-01', 11800000, 21800000], ['2026-04-03', -2500000, 19300000], ['2026-04-03', -1770, 19298230]]);
    expect(l[0].ref).toBe('0000609112345678'); expect(l[1]).toMatchObject({ text: 'ACH D- RENT APRIL CONTINUED TEXT', ref: null });
  });
  it('reads tabs and turns the newest-first order round', () => expect(ok(readStatement(SBI)).map((x) => [x.day, x.paise])).toEqual([['2026-04-01', 200000], ['2026-04-02', -50000]]));
  it('reads one amount with Dr and Cr', () => expect(ok(readStatement(TYPED)).map((x) => x.paise)).toEqual([100000, -40000]));
  it('says what is wrong', () => { expect(readStatement('')).toEqual({ problem: 'EMPTY' }); expect(readStatement('a,b\n1,2')).toEqual({ problem: 'NO_HEADER' }); expect(readStatement('Date,Narration,Debit,Credit\nx,y,z,')).toEqual({ problem: 'NO_LINES' }); });
  it('reads days day first and refuses impossible ones', () => expect(['31/12/2026', '1-Apr-26', '2026-04-01', '01/04/2026 10:22:01', '31/02/2026', 'Total', '13/13/2026'].map(readDay)).toEqual(['2026-12-31', '2026-04-01', '2026-04-01', '2026-04-01', null, null, null]));
  it('reads amounts', () => expect(['1,23,456.70 Cr', '500 Dr', '-12.5', '(300.00)', '₹ 40', '', '-', 'NIL'].map(readPaise)).toEqual([12345670, -50000, -1250, -30000, 4000, null, null, null]));
  it('the same file twice gives the same keys, equal lines stay two', () => { const l = ok(readStatement(HDFC)); expect(lineKeys(l)).toEqual(lineKeys(l)); expect(new Set(lineKeys([l[0], l[0]])).size).toBe(2); });
  it('remembers the topic without the numbers', () => expect(lineTopic('ACH D-1234 RENT APRIL 99')).toBe('ach rent april'));
});

describe('matching', () => {
  const leg = (key: string, day: string, paise: number, more: Partial<MoneyLeg> = {}): MoneyLeg => ({ key, day, paise, text: '', party: null, ref: key, bankRef: null, cheque: false, account: 'bank', ...more }), line = (id: string, day: string, paise: number, text = '', ref: string | null = null) => ({ id, day, paise, text, ref, balancePaise: null });
  it('the reference decides', () => { const s = suggest(line('1', '2026-05-20', 500, 'UPI 609112345678'), [leg('a', '2026-05-19', 500), leg('b', '2026-04-01', 500, { bankRef: '609112345678' })], 'bank'); expect(s[0].key).toBe('b'); expect(s[0].score).toBeGreaterThanOrEqual(100); });
  it('the amount must be the same, and the day near', () => { expect(suggest(line('1', '2026-05-20', 500), [leg('a', '2026-05-20', -500), leg('b', '2026-05-20', 501), leg('c', '2026-05-01', 500)], 'bank')).toEqual([]); expect(suggest(line('1', '2026-05-20', -500), [leg('q', '2026-03-10', -500, { cheque: true })], 'bank')).toHaveLength(1); });
  it('only what is beyond doubt is ticked off alone', () => {
    expect(sureMatches([line('1', '2026-05-20', 500), line('2', '2026-05-21', 500)], [leg('a', '2026-05-20', 500)], 'bank')).toEqual([]);
    expect(sureMatches([line('1', '2026-05-20', 500), line('2', '2026-05-21', 700)], [leg('a', '2026-05-20', 500), leg('b', '2026-05-20', 700), leg('c', '2026-05-21', 700)], 'bank')).toEqual([{ id: '1', key: 'a' }]);
  });
});
