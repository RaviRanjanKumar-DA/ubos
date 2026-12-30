import { describe, expect, it } from 'vitest';
import { fillOffer, icsEvent, jobPay, jobPosting, jobYears, OFFER_FIELDS, OFFER_TEXT, openOfferFields, readJobText, resumeType, type OfferValues, type PublicJob } from './recruitment';

const job: PublicJob = { slug: 'x', title: 'Teacher', description: 'Teach <b>maths</b>\n\nDaily', employmentType: 'part_time', place: 'office', city: 'Pune', openings: 1, yearsMin: 1, yearsMax: null, skills: [], payMinPaise: 2_000_000, payMaxPaise: 3_000_000, payPer: 'month', publishedAt: '2026-12-24T10:00:00Z', closesOn: '2027-01-31', questions: [] };

describe('hiring', () => {
  it('says pay and experience in words', () => {
    expect(jobPay(job)).toBe('₹20,000 to ₹30,000 a month');
    expect(jobPay({ payMinPaise: null, payMaxPaise: 50_000_000, payPer: 'year' })).toBe('Up to ₹5,00,000 a year');
    expect(jobPay({ payPer: 'month' })).toBeNull();
    expect([jobYears(1, null), jobYears(null, 3), jobYears(null, null)]).toEqual(['1+ years', '0 to 3 years', null]);
  });
  it('makes a job posting for Google', () => {
    const p = jobPosting(job, 'Batraa', 'https://x')!;
    expect(p).toMatchObject({ employmentType: 'PART_TIME', validThrough: '2027-01-31T23:59:59+05:30', directApply: true });
    expect(p.description).toBe('<p>Teach &lt;b&gt;maths&lt;/b&gt;</p><p>Daily</p>');
    expect(jobPosting({ ...job, city: null }, 'B', 'u')).toBeNull();
    expect(jobPosting({ ...job, city: null, place: 'home' }, 'B', 'u')).toMatchObject({ jobLocationType: 'TELECOMMUTE' });
  });
  it('tells files by their bytes', () => {
    const b = (s: string) => new TextEncoder().encode(s);
    expect(resumeType(b('%PDF-1.7'))?.ext).toBe('pdf');
    expect(resumeType(new Uint8Array([0x50, 0x4b, 3, 4]))?.ext).toBe('docx');
    expect(resumeType(b('<html>'))).toBeNull();
    expect(resumeType(new Uint8Array())).toBeNull();
  });
  it('fills an offer letter and finds open fields', () => {
    const v = Object.fromEntries(OFFER_FIELDS.map((k) => [k, k.toUpperCase()])) as OfferValues, text = fillOffer(OFFER_TEXT, v);
    expect(openOfferFields(text)).toEqual([]);
    expect(text).toContain('Dear NAME');
    expect(openOfferFields(fillOffer('{{name}} {{bonus}} {{ my note }}', v))).toEqual(['bonus', 'my note']);
    expect(fillOffer('{{constructor}}', v)).toBe('{{constructor}}');
  });
  it('writes a calendar file', () => {
    const f = icsEvent({ uid: 'a', start: new Date('2026-12-25T05:30:00Z'), minutes: 30, title: 'Interview, round 1' });
    expect(f).toContain('DTSTART:20261225T053000Z\r\nDTEND:20261225T060000Z');
    expect(f).toContain('SUMMARY:Interview\\, round 1');
  });
  it('reads the AI answer safely', () => {
    expect(readJobText({ description: ' Text ', skills: ['A', 3, ' '] })).toEqual({ description: 'Text', skills: ['A'] });
    expect(readJobText(null)).toEqual({ description: '', skills: [] });
  });
});
