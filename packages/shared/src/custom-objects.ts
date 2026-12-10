/**
 * Custom modules (slice 6.1): an organization designs its own objects (Properties, Vehicles, Courses…) with fields,
 * and keeps records of them linked to leads, customers and each other. These pure helpers check a record's values
 * the same way in the API, the screens and the tests.
 */

export const CUSTOM_FIELD_TYPES = {
  text: 'Text',
  long_text: 'Long text',
  number: 'Number',
  amount: 'Amount (₹)',
  date: 'Date',
  select: 'Pick one',
  multi_select: 'Pick several',
  checkbox: 'Yes / no',
  email: 'Email',
  phone: 'Phone',
  url: 'Web link',
  lead: 'Link to a lead',
  customer: 'Link to a customer',
  record: 'Link to another record',
  user: 'A person in the team',
} as const;
export type CustomFieldType = keyof typeof CUSTOM_FIELD_TYPES;
export const LINK_TYPES: CustomFieldType[] = ['lead', 'customer', 'record'];

export const MAX_CUSTOM_OBJECTS = 30;
export const MAX_CUSTOM_FIELDS = 60;
export const MAX_OPTIONS = 100;
const KEY = /^[a-z][a-z0-9_]{1,39}$/;
const RESERVED = new Set(['id', 'owner', 'title', 'number', 'created', 'updated', 'workspace', 'new', 'report', 'related']);

export interface CustomFieldDef { key: string; label: string; type: CustomFieldType; options?: string[]; required?: boolean; targetObjectId?: string | null; isArchived?: boolean }
export type RecordLink = { fieldKey: string; kind: 'lead' | 'customer' | 'record'; targetId: string };

/** A key made from a label: "Plot size (sq ft)" → "plot_size_sq_ft". */
export function keyFromLabel(label: string) {
  const k = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return /^[a-z]/.test(k) ? k : `f_${k}`.slice(0, 40);
}

export function checkKey(key: string): string | null {
  if (!KEY.test(key)) return 'Use 2 to 40 small letters, digits or _, starting with a letter';
  if (RESERVED.has(key)) return `"${key}" is reserved`;
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Checks and normalises submitted values against the fields. Only keys of live fields are kept; a field left out keeps
 * its old value (pass `existing`). Returns the clean data, problems per field, and the links to keep in sync.
 */
export function cleanRecordData(fields: CustomFieldDef[], input: Record<string, unknown>, existing: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const links: RecordLink[] = [];
  for (const f of fields) {
    if (f.isArchived) { if (f.key in existing) data[f.key] = existing[f.key]; continue; }
    const raw = f.key in input ? input[f.key] : existing[f.key];
    const blank = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
    if (blank) { if (f.required && f.type !== 'checkbox') errors[f.key] = `${f.label} is required`; continue; }
    const bad = (m: string) => { errors[f.key] = `${f.label}: ${m}`; };
    switch (f.type) {
      case 'text': case 'long_text': {
        const s = String(raw).trim();
        const max = f.type === 'text' ? 300 : 5000;
        if (s.length > max) bad(`at most ${max} characters`); else if (s) data[f.key] = s; else if (f.required) errors[f.key] = `${f.label} is required`;
        break;
      }
      case 'number': case 'amount': {
        const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,₹\s]/g, ''));
        if (!Number.isFinite(n) || Math.abs(n) > 1e13) bad('enter a number'); else data[f.key] = f.type === 'amount' ? Math.round(n * 100) / 100 : n;
        break;
      }
      case 'date': {
        const s = String(raw).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00Z`).getTime())) bad('enter a date'); else data[f.key] = s;
        break;
      }
      case 'select': {
        const s = String(raw);
        if (!(f.options ?? []).includes(s)) bad('pick one of the choices'); else data[f.key] = s;
        break;
      }
      case 'multi_select': {
        const list = (Array.isArray(raw) ? raw : [raw]).map(String);
        if (list.some((x) => !(f.options ?? []).includes(x))) bad('pick from the choices'); else data[f.key] = [...new Set(list)];
        break;
      }
      case 'checkbox': data[f.key] = raw === true || raw === 'true' || raw === 1 || raw === '1'; break;
      case 'email': {
        const s = String(raw).trim().toLowerCase();
        if (!EMAIL.test(s) || s.length > 200) bad('enter a valid email'); else data[f.key] = s;
        break;
      }
      case 'phone': {
        const s = String(raw).replace(/[^\d+]/g, '');
        if (s.replace(/\D/g, '').length < 6 || s.length > 16) bad('enter a valid phone number'); else data[f.key] = s;
        break;
      }
      case 'url': {
        const s = String(raw).trim();
        let ok = false;
        try { const u = new URL(s); ok = u.protocol === 'https:' || u.protocol === 'http:'; } catch { ok = false; }
        if (!ok || s.length > 500) bad('enter a web link starting with http(s)://'); else data[f.key] = s;
        break;
      }
      case 'lead': case 'customer': case 'record': case 'user': {
        const s = String(raw);
        if (!UUID.test(s)) { bad('pick from the list'); break; }
        data[f.key] = s;
        if (f.type !== 'user') links.push({ fieldKey: f.key, kind: f.type, targetId: s });
        break;
      }
    }
  }
  return { data, errors, links };
}

/** The title of a record: its title field, else the first text field with a value. */
export function recordTitle(fields: CustomFieldDef[], data: Record<string, unknown>, titleKey?: string | null, fallback = 'Untitled') {
  const pick = titleKey && data[titleKey] != null && data[titleKey] !== '' ? data[titleKey] : fields.filter((f) => !f.isArchived && (f.type === 'text' || f.type === 'email' || f.type === 'phone')).map((f) => data[f.key]).find((v) => v != null && v !== '');
  return pick == null ? fallback : String(pick).slice(0, 200);
}

/** One value as plain text (lists and CSV). Links show their label when one is given. */
export function displayValue(f: CustomFieldDef, v: unknown, labels: Record<string, string> = {}) {
  if (v === undefined || v === null || v === '') return '';
  if (f.type === 'checkbox') return v ? 'Yes' : 'No';
  if (f.type === 'amount') return `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  if (f.type === 'multi_select' && Array.isArray(v)) return v.join(', ');
  if (LINK_TYPES.includes(f.type) || f.type === 'user') return labels[String(v)] ?? '';
  return String(v);
}

/** Group-by report: counts (and sums of number / amount fields) per value. Multi-picks count once per choice. */
export function groupRecords(rows: { data: Record<string, unknown>; ownerId: string; createdAt: Date | string }[], by: { kind: 'field'; field: CustomFieldDef } | { kind: 'owner' } | { kind: 'month' }, sumKey?: string | null) {
  const out = new Map<string, { key: string; count: number; sum: number }>();
  const add = (k: string, r: { data: Record<string, unknown> }) => {
    const g = out.get(k) ?? { key: k, count: 0, sum: 0 };
    g.count++;
    if (sumKey) { const n = Number(r.data[sumKey]); if (Number.isFinite(n)) g.sum += n; }
    out.set(k, g);
  };
  for (const r of rows) {
    if (by.kind === 'owner') add(r.ownerId, r);
    else if (by.kind === 'month') add(new Date(r.createdAt).toISOString().slice(0, 7), r);
    else {
      const v = r.data[by.field.key];
      if (by.field.type === 'multi_select' && Array.isArray(v) && v.length) for (const x of v) add(String(x), r);
      else if (by.field.type === 'checkbox') add(v ? 'Yes' : 'No', r);
      else if (by.field.type === 'date' && typeof v === 'string') add(v.slice(0, 7), r);
      else add(v === undefined || v === null || v === '' ? '(empty)' : String(v), r);
    }
  }
  return [...out.values()].sort((a, b) => (by.kind === 'month' ? a.key.localeCompare(b.key) : b.count - a.count || a.key.localeCompare(b.key)));
}
