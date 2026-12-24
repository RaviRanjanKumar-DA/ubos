import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  BUSINESS_DOC_TYPES, BUSINESS_ENTITIES, EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, GST_SCHEMES, GST_STATES, REPEATS, STEP_STATES, SUPPLY_KINDS,
  addDays, businessSteps, dayGap, dueDates, dueStage, evidenceType, expiryStage, ownDueDates, safeFileName, setupProgress,
  type BusinessProfileInput, type DueDate, type Repeat, type StepState,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { decrypt, encrypt, randomToken } from '../../auth/crypto';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { istDate } from '../../common/ist';
import { notify } from '../../common/notify';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { activePeople, holdersOf } from '../compliance/holders';

const VIEW = 'business.view';
const MANAGE = 'business.manage';
const AHEAD_DAYS = 120;
const BACK_DAYS = 60;

const keysOf = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => { const t = new Date(`${d}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && d >= '1900-01-01' && d <= '2100-12-31'; }, 'Not a real date');
const Profile = z.object({
  entity: z.enum(keysOf(BUSINESS_ENTITIES)),
  stateCode: z.string().refine((s) => !!GST_STATES[s], 'Choose a state'),
  supply: z.enum(keysOf(SUPPLY_KINDS)),
  turnoverLakh: z.number().int().min(0).max(10_000_000),
  employees: z.number().int().min(0).max(1_000_000),
  interstate: z.boolean(), marketplace: z.boolean(), food: z.boolean(), importExport: z.boolean(), premises: z.boolean(),
  gstScheme: z.enum(keysOf(GST_SCHEMES)), deductsTds: z.boolean(), taxAudit: z.boolean(),
  startedOn: Day.nullable(),
}).strict();
const Step = z.object({ state: z.enum(keysOf(STEP_STATES)), note: z.string().trim().max(500).nullable().optional() }).strict();
const DocMeta = z.object({
  docType: z.enum(keysOf(BUSINESS_DOC_TYPES)), title: z.string().trim().min(2).max(120),
  number: z.string().trim().max(60).nullable().optional(), expiresOn: Day.nullable().optional(),
}).strict();
const Upload = z.object({ docType: z.enum(keysOf(BUSINESS_DOC_TYPES)), title: z.string().trim().min(2).max(120), fileName: z.string().min(1).max(200) });
const Own = z.object({ title: z.string().trim().min(2).max(120), firstOn: Day, repeat: z.enum(keysOf(REPEATS)).default('none') }).strict();
const Filed = z.object({ key: z.string().max(120), doneOn: Day, reference: z.string().trim().max(80).nullable().optional() }).strict();

const today = () => istDate(new Date());
const asInput = (p: Prisma.BusinessProfileGetPayload<object>) => p as unknown as BusinessProfileInput;

/** Every filing date and own date in a range, without the ones from before the profile was first saved. */
async function datesBetween(tx: Tx, from: string, to: string): Promise<DueDate[]> {
  const [profile, own] = await Promise.all([tx.businessProfile.findUnique({ where: { tenantId: tenantId() } }), tx.businessDue.findMany()]);
  const legal = profile ? dueDates(asInput(profile), from > profile.trackFrom ? from : profile.trackFrom, to) : [];
  const mine = own.flatMap((o) => ownDueDates({ id: o.id, title: o.title, firstOn: o.firstOn, repeat: o.repeat as Repeat }, from, to));
  return [...legal, ...mine].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** Once a day after 9 am IST: filings due soon or just missed, and papers that expire. Each stage is told once. */
export class BusinessReminders {
  constructor(private db: DbService) {}

  async run(force: boolean) {
    const now = new Date();
    if (!force && Number(now.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })) < 9) return 0;
    const day = istDate(now);
    return this.db.tenant(async (tx) => {
      const docs = await tx.businessDocument.findMany({ where: { expiresOn: { not: null, lte: addDays(day, 30) } }, select: { id: true, title: true, expiresOn: true } });
      const dates = await datesBetween(tx, addDays(day, -3), addDays(day, 7));
      const filed = dates.length ? new Set((await tx.businessFiling.findMany({ where: { key: { in: dates.map((d) => d.key) } }, select: { key: true } })).map((f) => f.key)) : new Set<string>();
      const items: { key: string; title: string; link: string }[] = [];
      for (const d of dates) {
        const stage = filed.has(d.key) ? null : dueStage(dayGap(day, d.dueOn));
        if (!stage) continue;
        const what = d.period && d.kind !== 'own' ? `${d.title}, ${d.period}` : d.title;
        const when = stage === 'missed' ? `was due on ${d.dueOn}` : stage === 'today' ? 'is due today' : stage === 'tomorrow' ? 'is due tomorrow' : `is due on ${d.dueOn}`;
        items.push({ key: `biz:${d.key}:${d.dueOn}:${stage}`, title: `${what} ${when}`, link: '/app/business-setup?tab=dates' });
      }
      for (const d of docs) {
        const stage = expiryStage(dayGap(day, d.expiresOn!));
        if (!stage) continue;
        items.push({ key: `bizdoc:${d.id}:${d.expiresOn}:${stage}`, title: stage === 'expired' ? `${d.title} has expired` : stage === 'today' ? `${d.title} expires today` : `${d.title} expires on ${d.expiresOn}`, link: '/app/business-setup?tab=documents' });
      }
      const fresh: typeof items = [];
      for (const i of items) if ((await tx.reminderMark.createMany({ data: [{ tenantId: tenantId(), key: i.key }], skipDuplicates: true })).count) fresh.push(i);
      if (!fresh.length) return 0;
      const people = holdersOf(await activePeople(tx), [MANAGE]).map((p) => p.id);
      for (const i of fresh) await notify(tx, people, { type: 'reminder', title: i.title, link: i.link });
      return fresh.length;
    });
  }
}

/** Start a business (8.1): what to register, a locker for the papers, and what to file by when. One set per organization. */
export class BusinessController {
  constructor(private db: DbService) {}

  overview() {
    return this.db.tenant(async (tx) => {
      const [profile, states] = await Promise.all([tx.businessProfile.findUnique({ where: { tenantId: tenantId() } }), tx.businessStepState.findMany()]);
      if (!profile) return { profile: null, steps: [], progress: null };
      const by = new Map(states.map((s) => [s.key, s]));
      const steps = businessSteps(asInput(profile));
      return {
        profile: parse(Profile.strip(), profile),
        steps: steps.map((s) => ({ ...s, state: (by.get(s.key)?.state ?? 'todo') as StepState, note: by.get(s.key)?.note ?? null })),
        progress: setupProgress(steps, Object.fromEntries(states.map((s) => [s.key, s.state as StepState]))),
      };
    });
  }

  saveProfile(body: unknown) {
    const input = parse(Profile, body);
    return this.db.tenant(async (tx) => {
      const before = await tx.businessProfile.findUnique({ where: { tenantId: tenantId() } });
      const data = { ...input, updatedById: auth().userId };
      const p = await tx.businessProfile.upsert({ where: { tenantId: tenantId() }, update: data, create: { ...data, tenantId: tenantId(), trackFrom: today() } });
      await this.db.audit(tx, { entity: 'business_profile', entityId: p.id, action: 'business.profile_saved', oldValue: before ? { entity: before.entity, gstScheme: before.gstScheme } : undefined, newValue: { entity: p.entity, gstScheme: p.gstScheme, stateCode: p.stateCode } });
      return { ok: true };
    });
  }

  setStep(key: string, body: unknown) {
    const input = parse(Step, body);
    return this.db.tenant(async (tx) => {
      const profile = await tx.businessProfile.findUnique({ where: { tenantId: tenantId() } });
      if (!profile || !businessSteps(asInput(profile)).some((s) => s.key === key)) throw new NotFoundException({ code: 'STEP_NOT_FOUND', message: 'That step is not on your list' });
      const data = { state: input.state, ...(input.note !== undefined ? { note: input.note || null } : {}), updatedById: auth().userId };
      await tx.businessStepState.upsert({ where: { tenantId_key: { tenantId: tenantId(), key } }, update: data, create: { ...data, tenantId: tenantId(), key } });
      await this.db.audit(tx, { entity: 'business_step', entityId: key, action: 'business.step_changed', newValue: { state: input.state } });
      return { ok: true };
    });
  }

  // ── Document locker ──

  documents() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.businessDocument.findMany({ orderBy: [{ docType: 'asc' }, { createdAt: 'desc' }], take: 500, select: { id: true, docType: true, title: true, numberLast4: true, fileName: true, sizeBytes: true, expiresOn: true, createdAt: true } });
      const now = today();
      return rows.map((d) => ({ ...d, daysLeft: d.expiresOn ? dayGap(now, d.expiresOn) : null }));
    });
  }

  private async store(req: Request, fileName: string) {
    rateLimit(`business-doc:${tenantId()}`, 30);
    const data = await readBody(req, EVIDENCE_MAX_BYTES);
    if (!data.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'The file is empty' });
    const ext = evidenceType(fileName, data.subarray(0, 512));
    if (!ext) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Choose a PDF, PNG, JPG, Word, Excel, CSV or text file (its contents must match its type)' });
    const fileKey = `${tenantId()}/business/${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(fileKey, data);
    return { fileKey, fileName: `${safeFileName(fileName).replace(/\.[A-Za-z0-9]{2,5}$/, '')}.${ext}`, mimeType: EVIDENCE_TYPES[ext].mime, sizeBytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
  }

  /** Raw file body; the type and title come in the address, the number never does (addresses end up in server logs). */
  async addDocument(q: unknown, req: Request) {
    const input = parse(Upload, q);
    const file = await this.store(req, input.fileName);
    try {
      return await this.db.tenant(async (tx) => {
        const d = await tx.businessDocument.create({ data: { ...file, tenantId: tenantId(), docType: input.docType, title: input.title, uploadedById: auth().userId } });
        await this.db.audit(tx, { entity: 'business_document', entityId: d.id, action: 'business.document_added', newValue: { docType: d.docType, title: d.title, fileName: d.fileName, sha256: d.sha256 } });
        return { id: d.id };
      });
    } catch (e) { await storage.remove(file.fileKey); throw e; }
  }

  private async doc(tx: Tx, id: string) {
    const d = await tx.businessDocument.findUnique({ where: { id } });
    if (!d) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found' });
    return d;
  }

  /** `number` left out keeps the saved one; null clears it. */
  updateDocument(id: string, body: unknown) {
    const input = parse(DocMeta, body);
    return this.db.tenant(async (tx) => {
      const before = await this.doc(tx, id);
      const number = input.number === undefined ? {} : input.number ? { numberEnc: encrypt(input.number), numberLast4: input.number.length > 4 ? input.number.slice(-4) : null } : { numberEnc: null, numberLast4: null };
      await tx.businessDocument.update({ where: { id }, data: { docType: input.docType, title: input.title, ...(input.expiresOn !== undefined ? { expiresOn: input.expiresOn } : {}), ...number } });
      await this.db.audit(tx, { entity: 'business_document', entityId: id, action: 'business.document_changed', oldValue: { title: before.title, expiresOn: before.expiresOn }, newValue: { title: input.title, expiresOn: input.expiresOn ?? before.expiresOn, numberChanged: input.number !== undefined } });
      return { ok: true };
    });
  }

  /** A renewed paper takes the old one's place; the old file is removed. */
  async replaceFile(id: string, q: unknown, req: Request) {
    const { fileName } = parse(z.object({ fileName: z.string().min(1).max(200) }), q);
    await this.db.tenant((tx) => this.doc(tx, id));
    const file = await this.store(req, fileName);
    let old: string;
    try {
      old = await this.db.tenant(async (tx) => {
        const before = await this.doc(tx, id);
        await tx.businessDocument.update({ where: { id }, data: file });
        await this.db.audit(tx, { entity: 'business_document', entityId: id, action: 'business.document_replaced', oldValue: { fileName: before.fileName, sha256: before.sha256 }, newValue: { fileName: file.fileName, sha256: file.sha256 } });
        return before.fileKey;
      });
    } catch (e) { await storage.remove(file.fileKey); throw e; }
    await storage.remove(old);
    return { ok: true };
  }

  number(id: string) {
    return this.db.tenant(async (tx) => {
      const d = await this.doc(tx, id);
      await this.db.audit(tx, { entity: 'business_document', entityId: id, action: 'business.document_number_seen', newValue: { title: d.title } });
      return { number: d.numberEnc ? decrypt(d.numberEnc) : null };
    });
  }

  async file(id: string, res: Response) {
    const d = await this.db.tenant(async (tx) => {
      const x = await this.doc(tx, id);
      await this.db.audit(tx, { entity: 'business_document', entityId: id, action: 'business.document_opened', newValue: { fileName: x.fileName } });
      return x;
    });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(await storage.get(d.fileKey), { type: d.mimeType, disposition: `attachment; filename="${safeFileName(d.fileName)}"` });
  }

  async removeDocument(id: string) {
    const d = await this.db.tenant(async (tx) => {
      const x = await this.doc(tx, id);
      await tx.businessDocument.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'business_document', entityId: id, action: 'business.document_removed', oldValue: { title: x.title, docType: x.docType, fileName: x.fileName, sha256: x.sha256 } });
      return x;
    });
    await storage.remove(d.fileKey);
    return { ok: true };
  }

  // ── Filing dates ──

  dates() {
    return this.db.tenant(async (tx) => {
      const now = today();
      const all = await datesBetween(tx, addDays(now, -BACK_DAYS), addDays(now, AHEAD_DAYS));
      const filed = new Map((await tx.businessFiling.findMany({ where: { key: { in: all.map((d) => d.key) } } })).map((f) => [f.key, f]));
      return {
        today: now,
        dates: all.map((d) => { const f = filed.get(d.key); return { ...d, daysLeft: dayGap(now, d.dueOn), done: f ? { on: f.doneOn, reference: f.reference } : null }; }),
        own: await tx.businessDue.findMany({ orderBy: { firstOn: 'asc' }, select: { id: true, title: true, firstOn: true, repeat: true } }),
      };
    });
  }

  addOwn(body: unknown) {
    const input = parse(Own, body);
    return this.db.tenant(async (tx) => {
      if ((await tx.businessDue.count()) >= 200) throw new BadRequestException({ code: 'TOO_MANY', message: 'At most 200 own dates' });
      const d = await tx.businessDue.create({ data: { ...input, tenantId: tenantId(), createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'business_due', entityId: d.id, action: 'business.date_added', newValue: input });
      return { id: d.id };
    });
  }

  removeOwn(id: string) {
    return this.db.tenant(async (tx) => {
      const d = await tx.businessDue.findUnique({ where: { id } });
      if (!d) throw new NotFoundException({ code: 'DATE_NOT_FOUND', message: 'Date not found' });
      await tx.businessDue.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'business_due', entityId: id, action: 'business.date_removed', oldValue: { title: d.title, firstOn: d.firstOn, repeat: d.repeat } });
      return { ok: true };
    });
  }

  /** Marks one date as filed. Only a date that is on the list can be marked. */
  markFiled(body: unknown) {
    const input = parse(Filed, body);
    if (input.doneOn > today()) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'The filing date cannot be in the future' });
    return this.db.tenant(async (tx) => {
      const now = today();
      const due = (await datesBetween(tx, addDays(now, -BACK_DAYS), addDays(now, AHEAD_DAYS))).find((d) => d.key === input.key);
      if (!due) throw new NotFoundException({ code: 'DATE_NOT_FOUND', message: 'That date is not on your list' });
      const data = { title: due.title, dueOn: due.dueOn, doneOn: input.doneOn, reference: input.reference || null, doneById: auth().userId };
      const f = await tx.businessFiling.upsert({ where: { tenantId_key: { tenantId: tenantId(), key: due.key } }, update: data, create: { ...data, tenantId: tenantId(), key: due.key } });
      await this.db.audit(tx, { entity: 'business_filing', entityId: f.id, action: 'business.filed', newValue: { key: due.key, doneOn: f.doneOn, reference: f.reference } });
      return { ok: true };
    });
  }

  unmarkFiled(body: unknown) {
    const { key } = parse(z.object({ key: z.string().max(120) }).strict(), body);
    return this.db.tenant(async (tx) => {
      const f = await tx.businessFiling.findUnique({ where: { tenantId_key: { tenantId: tenantId(), key } } });
      if (!f) throw new NotFoundException({ code: 'DATE_NOT_FOUND', message: 'That date is not marked as filed' });
      await tx.businessFiling.delete({ where: { id: f.id } });
      await this.db.audit(tx, { entity: 'business_filing', entityId: f.id, action: 'business.filing_undone', oldValue: { key, doneOn: f.doneOn, reference: f.reference } });
      return { ok: true };
    });
  }
}

/** Routes of BusinessController (Express). Organization-wide papers, so only organization-wide grants open them. */
export const BusinessRoutes = controller({ prefix: 'api/v1/business', create: (get) => new BusinessController(get(DbService)) }, (r, c) => {
  const see = { perm: VIEW, minScope: 'ORGANIZATION' } as const;
  const edit = { perm: MANAGE, minScope: 'ORGANIZATION' } as const;
  r.get('', see, () => c.overview());
  r.put('profile', edit, (req) => c.saveProfile(req.body));
  r.put('steps/:key', edit, (req) => c.setStep(param(req, 'key'), req.body));
  r.get('documents', see, () => c.documents());
  r.post('documents', edit, (req) => c.addDocument(query(req), req));
  r.put('documents/:id', edit, (req) => c.updateDocument(param(req, 'id'), req.body));
  r.post('documents/:id/file', { ...edit, status: 200 }, (req) => c.replaceFile(param(req, 'id'), query(req), req));
  r.get('documents/:id/number', edit, (req) => c.number(param(req, 'id')));
  r.get('documents/:id/file', see, (req, res) => c.file(param(req, 'id'), res));
  r.delete('documents/:id', edit, (req) => c.removeDocument(param(req, 'id')));
  r.get('dates', see, () => c.dates());
  r.post('dates', edit, (req) => c.addOwn(req.body));
  r.delete('dates/:id', edit, (req) => c.removeOwn(param(req, 'id')));
  r.post('filings', { ...edit, status: 200 }, (req) => c.markFiled(req.body));
  r.post('filings/undo', { ...edit, status: 200 }, (req) => c.unmarkFiled(req.body));
});
