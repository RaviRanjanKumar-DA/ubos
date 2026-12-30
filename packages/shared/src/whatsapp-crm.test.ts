import { expect, it } from 'vitest';
import { chatLink, fitsType, isOpenNow, linkCode, linkText, middle, newLinkCode, waFile, waTier, waitText } from './whatsapp-crm';
it('knows opening hours', () => {
  const h = { '1': [[600, 1140]] };
  expect(isOpenNow(h, new Date('2027-01-04T10:30:00+05:30'))).toBe(true);
  expect(isOpenNow(h, new Date('2027-01-04T19:00:00+05:30'))).toBe(false);
  expect(isOpenNow(h, new Date('2027-01-04T10:30:00+05:30'), new Set(['2027-01-04']))).toBe(false);
  expect(isOpenNow({}, new Date())).toBe(true);
});
it('finds which link a chat came from', () => {
  const code = newLinkCode();
  expect(linkCode(linkText('I want to know more', code))).toBe(code);
  expect(linkCode('hello [ABC]')).toBeNull();
  expect(chatLink('+91 98123 45678', 'Hi', 'ABCDE')).toBe('https://wa.me/919812345678?text=Hi%20%5BABCDE%5D');
});
it('checks files by name and by content', () => {
  expect(waFile('Bill.PDF')).toMatchObject({ kind: 'document', type: 'application/pdf' });
  expect(waFile('run.exe')).toBeNull();
  expect(waFile('page.html')).toBeNull();
  expect(fitsType(new TextEncoder().encode('%PDF-1.7'), 'application/pdf')).toBe(true);
  expect(fitsType(new TextEncoder().encode('MZ......'), 'image/png')).toBe(false);
});
it('reads limits and times', () => {
  expect(waTier('TIER_1K')).toBe(1000); expect(waTier('TIER_UNLIMITED')).toBeNull(); expect(waTier('x')).toBeUndefined();
  expect(middle([5, 1, 9])).toBe(5); expect(middle([])).toBeNull(); expect(waitText(5400)).toBe('1 h 30 min');
});
