/** Hiring (8.28): job openings, candidates, interviews and offer letters. */

export const CANDIDATE_STAGES = { applied: 'New', shortlisted: 'Shortlisted', interview: 'Interview', offer: 'Offer', hired: 'Hired', rejected: 'Not selected', withdrawn: 'Withdrew' } as const;
export type CandidateStage = keyof typeof CANDIDATE_STAGES;
export const OPEN_STAGES: CandidateStage[] = ['applied', 'shortlisted', 'interview', 'offer'];
export const JOB_TYPES = { full_time: 'Full time', part_time: 'Part time', contract: 'Contract', intern: 'Internship' } as const;
export type JobType = keyof typeof JOB_TYPES;
export const JOB_PLACES = { office: 'At our place', hybrid: 'Partly from home', home: 'From home', field: 'Field work' } as const;
export type JobPlace = keyof typeof JOB_PLACES;
export const INTERVIEW_MODES = { video: 'Video call', phone: 'Phone call', office: 'In person' } as const;
export type InterviewMode = keyof typeof INTERVIEW_MODES;
export const RECRUIT = { resumeBytes: 5 * 1024 * 1024, questions: 5, keepMonths: 12 } as const;
export interface JobQuestion { id: string; type: 'text' | 'yesno'; label: string; required: boolean }

const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
/** "₹20,000 to ₹30,000 a month"; null when nothing is told. */
export function jobPay(j: { payMinPaise?: number | null; payMaxPaise?: number | null; payPer: string }): string | null {
  const { payMinPaise: a, payMaxPaise: b } = j, per = j.payPer === 'year' ? 'a year' : 'a month';
  if (!a && !b) return null;
  return `${a && b && a !== b ? `${inr(a)} to ${inr(b)}` : a ? (b ? inr(a) : `From ${inr(a)}`) : `Up to ${inr(b!)}`} ${per}`;
}
export const jobYears = (min: number | null | undefined, max: number | null | undefined) => (min == null && max == null ? null : max == null ? `${min}+ years` : `${min ?? 0} to ${max} years`);

export interface PublicJob {
  slug: string; title: string; description: string; employmentType: JobType; place: JobPlace; city: string | null; openings: number; yearsMin: number | null; yearsMax: number | null; skills: string[];
  payMinPaise: number | null; payMaxPaise: number | null; payPer: 'month' | 'year'; publishedAt: string; closesOn: string | null; questions: JobQuestion[];
}
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** What Google for Jobs reads. Without a city (and not from home) Google would refuse it, so nothing is sent. */
export function jobPosting(j: PublicJob, organization: string, url: string) {
  if (!j.city && j.place !== 'home') return null;
  const pay = j.payMinPaise || j.payMaxPaise ? { baseSalary: { '@type': 'MonetaryAmount', currency: 'INR', value: { '@type': 'QuantitativeValue', unitText: j.payPer === 'year' ? 'YEAR' : 'MONTH', ...(j.payMinPaise ? { minValue: j.payMinPaise / 100 } : {}), ...(j.payMaxPaise ? { maxValue: j.payMaxPaise / 100 } : {}) } } } : {};
  return {
    '@context': 'https://schema.org', '@type': 'JobPosting', title: j.title, url, description: `<p>${escapeHtml(j.description).replace(/\n+/g, '</p><p>')}</p>`, datePosted: j.publishedAt.slice(0, 10), directApply: true,
    ...(j.closesOn ? { validThrough: `${j.closesOn}T23:59:59+05:30` } : {}), employmentType: { full_time: 'FULL_TIME', part_time: 'PART_TIME', contract: 'CONTRACTOR', intern: 'INTERN' }[j.employmentType],
    hiringOrganization: { '@type': 'Organization', name: organization }, ...pay,
    ...(j.place === 'home' ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'India' } } : {}),
    ...(j.city ? { jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: j.city, addressCountry: 'IN' } } } : {}),
  };
}

/** The kind of a résumé file, told by its first bytes, never by its name. */
export function resumeType(b: Uint8Array): { mime: string; ext: string } | null {
  const is = (...x: number[]) => x.every((v, i) => b[i] === v);
  if (is(0x25, 0x50, 0x44, 0x46, 0x2d)) return { mime: 'application/pdf', ext: 'pdf' };
  if (is(0x50, 0x4b, 0x03, 0x04)) return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' };
  if (is(0xd0, 0xcf, 0x11, 0xe0)) return { mime: 'application/msword', ext: 'doc' };
  if (is(0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ext: 'jpg' };
  if (is(0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png', ext: 'png' };
  return null;
}

// ── Offer letter ──
/** Holds what the labour codes ask of a written appointment: post, category, wages, place, duties, PF and ESI. */
export const OFFER_TEXT = `Dear {{name}},

We are happy to offer you the position of {{designation}} at {{company}}.

1. Date of joining: {{joining_date}}
2. Type of employment: {{employment_type}}
3. Place of work: {{place}}
4. Pay: {{pay}} per year (cost to company). Basic pay and allowances are listed in your appointment letter.
5. Main duties: {{duties}}
6. Probation: {{probation}}
7. Notice period: {{notice}}
8. PF and ESI: as the law provides.

This offer is open until {{valid_until}}. It depends on correct documents: proof of identity, PAN, education and previous employment.

We look forward to working with you.

{{company}}`;
export const OFFER_FIELDS = ['name', 'designation', 'company', 'joining_date', 'employment_type', 'place', 'pay', 'duties', 'probation', 'notice', 'valid_until'] as const;
export type OfferValues = Record<(typeof OFFER_FIELDS)[number], string>;
export const fillOffer = (text: string, v: OfferValues) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k: string) => (Object.hasOwn(v, k) ? v[k as keyof OfferValues] : all));
/** Fields that are still open, so a letter with "{{…}}" in it is never sent. */
export const openOfferFields = (text: string) => [...new Set([...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]))];

/** A calendar file with one appointment. */
export function icsEvent(e: { uid: string; start: Date; minutes: number; title: string; place?: string | null; text?: string; cancelled?: boolean; sequence?: number }) {
  const at = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, ''), esc = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UBOS//EN', `METHOD:${e.cancelled ? 'CANCEL' : 'PUBLISH'}`, 'BEGIN:VEVENT', `UID:${e.uid}`, `SEQUENCE:${e.sequence ?? 0}`, `DTSTAMP:${at(new Date())}`, `DTSTART:${at(e.start)}`, `DTEND:${at(new Date(e.start.getTime() + e.minutes * 60_000))}`, `SUMMARY:${esc(e.title)}`, ...(e.place ? [`LOCATION:${esc(e.place)}`] : []), ...(e.text ? [`DESCRIPTION:${esc(e.text)}`] : []), `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

// ── The AI writes a first version of the job text ──
export const JOB_TEXT_SCHEMA = { type: 'object', additionalProperties: false, required: ['description', 'skills'], properties: { description: { type: 'string' }, skills: { type: 'array', items: { type: 'string' } } } } as const;
export function readJobText(r: unknown): { description: string; skills: string[] } {
  const x = r as { description?: unknown; skills?: unknown } | null;
  return { description: typeof x?.description === 'string' ? x.description.trim().slice(0, 6_000) : '', skills: (Array.isArray(x?.skills) ? x.skills : []).filter((s): s is string => typeof s === 'string' && !!s.trim()).map((s) => s.trim().slice(0, 40)).slice(0, 12) };
}
