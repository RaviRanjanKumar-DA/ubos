import type { Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { certificateNumber, CERTIFICATE_STYLES, cleanCertificateCode, courseProgress, showCertificateCode } from '@ubos/shared';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { COURSE_INCLUDE, lessonsOf, stepsOf } from '../courses/course-core';
import { certificateSheet, certificateUrl, newCode } from './certificate-core';

const MANAGE = 'events.manage';
const Text = (max: number) => z.string().trim().max(max).nullable().default(null).transform((v) => v || null);
const Design = z.object({
  name: z.string().trim().min(2).max(80),
  look: z.object({
    style: z.enum(Object.keys(CERTIFICATE_STYLES) as [keyof typeof CERTIFICATE_STYLES]), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), showLogo: z.boolean(),
    heading: z.string().trim().min(2).max(60), intro: z.string().trim().max(120), line: z.string().trim().max(160),
    signer1: Text(60), signer1Title: Text(60), signer2: Text(60), signer2Title: Text(60),
  }).strict(),
}).strict();
const Give = z.object({
  designId: z.string().uuid(), issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a real date'), email: z.boolean().default(false), course: z.string().trim().min(2).max(160).optional(),
  eventId: z.string().uuid().optional(), packageId: z.string().uuid().optional(), people: z.array(z.string().uuid()).min(1).max(500).optional(),
  person: z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().max(160).nullable().default(null) }).strict().optional(),
}).strict().refine((v) => [v.eventId, v.packageId, v.person].filter(Boolean).length === 1, 'Choose an event, a course or one person')
  .refine((v) => (v.person ? !!v.course : !!v.people?.length), 'Choose at least one person');
const List = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1) });
const PAGE = 50;
interface Person { id: string; name: string; email: string | null; customerId: string | null; ready: boolean; note: string; done?: number; of?: number; certificate: string | null }

/** Certificates of a business line (8.4): designs, giving them to people of an event or course, and cancelling a wrong one. */
export class CertificatesController {
  constructor(private db: DbService) {}

  options() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const [designs, events, courses, logo] = await Promise.all([
        tx.certificateDesign.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, look: true } }),
        tx.event.findMany({ where: { workspaceId: ws, isArchived: false, status: { in: ['published', 'completed'] }, startsAt: { lte: new Date() } }, orderBy: { startsAt: 'desc' }, take: 200, select: { id: true, title: true, startsAt: true } }),
        tx.package.findMany({ where: { workspaceId: ws, isArchived: false, OR: [{ videos: { some: { isArchived: false } } }, { accessGrants: { some: {} } }] }, orderBy: { name: 'asc' }, take: 500, select: { id: true, name: true } }),
        this.logo(tx),
      ]);
      return { designs, events, courses, hasLogo: !!logo, organization: ctx().tenant!.name };
    });
  }

  createDesign(body: unknown) {
    const input = parse(Design, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      if ((await tx.certificateDesign.count({ where: { workspaceId: ws, isArchived: false } })) >= 50) throw new BadRequestException({ code: 'TOO_MANY', message: 'Remove a design you no longer use first' });
      const d = await tx.certificateDesign.create({ data: { tenantId: tenantId(), workspaceId: ws, name: input.name, look: input.look, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'certificate_design', entityId: d.id, action: 'certificate_design.created', newValue: { name: d.name } });
      return { id: d.id };
    });
  }

  /** Changes a design for certificates given from now on. */
  saveDesign(id: string, body: unknown) {
    const input = parse(Design, body);
    return this.db.tenant(async (tx) => {
      const d = await this.design(tx, id);
      await tx.certificateDesign.update({ where: { id }, data: { name: input.name, look: input.look } });
      await this.db.audit(tx, { workspaceId: d.workspaceId, entity: 'certificate_design', entityId: id, action: 'certificate_design.updated', oldValue: { name: d.name }, newValue: { name: input.name } });
      return { ok: true };
    });
  }

  archiveDesign(id: string) {
    return this.db.tenant(async (tx) => {
      const d = await this.design(tx, id);
      await tx.certificateDesign.update({ where: { id }, data: { isArchived: true } });
      await this.db.audit(tx, { workspaceId: d.workspaceId, entity: 'certificate_design', entityId: id, action: 'certificate_design.archived', newValue: { name: d.name } });
      return { ok: true };
    });
  }

  people(q: { eventId?: string; packageId?: string }) {
    const input = parse(z.object({ eventId: z.string().uuid().optional(), packageId: z.string().uuid().optional() }).refine((v) => !!v.eventId !== !!v.packageId, 'Choose an event or a course'), q);
    return this.db.tenant(async (tx) => (input.eventId ? (await this.ofEvent(tx, input.eventId)).people : (await this.ofCourse(tx, input.packageId!)).people));
  }

  give(body: unknown) {
    const input = parse(Give, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const d = await this.design(tx, input.designId);
      // One at a time per organization: numbers have no gaps and two people cannot give the same certificate twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('certificate:' || current_setting('app.tenant_id')))`;
      const from = input.eventId ? await this.ofEvent(tx, input.eventId) : input.packageId ? await this.ofCourse(tx, input.packageId) : null;
      const chosen: Person[] = from ? from.people.filter((p) => input.people!.includes(p.id)) : [{ id: '', name: input.person!.name, email: input.person!.email, customerId: null, ready: true, note: '', certificate: null }];
      if (from && chosen.length !== new Set(input.people).size) throw new NotFoundException({ code: 'PERSON_NOT_FOUND', message: 'Someone you chose is no longer on this list. Open it again.' });
      const todo = chosen.filter((p) => !p.certificate);
      let seq = (await tx.certificate.aggregate({ _max: { seq: true } }))._max.seq ?? 0;
      const course = input.course ?? from!.title;
      const rows = todo.map((p) => ({
        tenantId: tenantId(), workspaceId: ws, designId: d.id, seq: ++seq, code: newCode(), name: p.name, course, issuedOn: new Date(input.issuedOn), look: d.look as Prisma.InputJsonValue, email: p.email, emailStatus: input.email && p.email ? 'queued' : 'none',
        customerId: p.customerId, eventId: input.eventId ?? null, registrationId: input.eventId ? p.id : null, packageId: input.packageId ?? null, createdById: auth().userId,
      }));
      if (rows.length) {
        await tx.certificate.createMany({ data: rows });
        await this.db.audit(tx, { workspaceId: ws, entity: 'certificate', entityId: input.eventId ?? input.packageId ?? d.id, action: 'certificate.given', newValue: { course, count: rows.length, first: certificateNumber(rows[0].seq), last: certificateNumber(seq), emailed: rows.filter((r) => r.emailStatus === 'queued').length } });
      }
      return { given: rows.length, already: chosen.length - todo.length, emails: rows.filter((r) => r.emailStatus === 'queued').length, url: rows.length === 1 ? certificateUrl(ctx().tenant!.slug, rows[0].code) : null };
    });
  }

  list(q: unknown) {
    const { q: text, page } = parse(List, q);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const code = text ? cleanCertificateCode(text) : null;
      const seq = text?.match(/^c-?0*(\d{1,9})$/i)?.[1];
      const where: Prisma.CertificateWhereInput = { workspaceId: ws, ...(text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { course: { contains: text, mode: 'insensitive' } }, ...(code ? [{ code }] : []), ...(seq ? [{ seq: Number(seq) }] : [])] } : {}) };
      const [total, rows] = await Promise.all([tx.certificate.count({ where }), tx.certificate.findMany({ where, orderBy: { seq: 'desc' }, skip: (page - 1) * PAGE, take: PAGE })]);
      return { total, pages: Math.max(1, Math.ceil(total / PAGE)), rows: rows.map((c) => ({ id: c.id, number: certificateNumber(c.seq), code: showCertificateCode(c.code), name: c.name, course: c.course, issuedOn: c.issuedOn.toISOString().slice(0, 10), status: c.status, revokeReason: c.revokeReason, email: c.email, emailStatus: c.emailStatus, customerId: c.customerId, url: certificateUrl(ctx().tenant!.slug, c.code) })) };
    });
  }

  /** Sends the email (again). */
  resend(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.certificate(tx, id);
      if (c.status !== 'valid') throw new BadRequestException({ code: 'CANCELLED', message: 'This certificate was cancelled' });
      if (!c.email) throw new BadRequestException({ code: 'NO_EMAIL', message: 'There is no email address for this person' });
      rateLimit(`certificate-mail:${id}`, 3);
      await tx.certificate.update({ where: { id }, data: { emailStatus: 'queued' } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'certificate', entityId: id, action: 'certificate.emailed', newValue: { number: certificateNumber(c.seq) } });
      return { ok: true };
    });
  }

  /** A wrong certificate is cancelled, never deleted: its QR then says it is not valid. */
  revoke(id: string, body: unknown) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Write the reason').max(300) }).strict(), body);
    return this.db.tenant(async (tx) => {
      const c = await this.certificate(tx, id);
      const done = await tx.certificate.updateMany({ where: { id, status: 'valid' }, data: { status: 'revoked', revokedAt: new Date(), revokedById: auth().userId, revokeReason: reason, ...(c.emailStatus === 'queued' ? { emailStatus: 'none' } : {}) } });
      if (!done.count) throw new ConflictException({ code: 'ALREADY_CANCELLED', message: 'This certificate is already cancelled' });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'certificate', entityId: id, action: 'certificate.cancelled', newValue: { number: certificateNumber(c.seq), reason } });
      return { ok: true };
    });
  }

  // ── Helpers ──

  /** Everyone with a confirmed place. Ready = they were checked in. */
  private async ofEvent(tx: Tx, eventId: string): Promise<{ title: string; people: Person[] }> {
    const e = await tx.event.findFirst({ where: { id: eventId, workspaceId: this.ws(), isArchived: false } });
    if (!e) throw new NotFoundException({ code: 'EVENT_NOT_FOUND', message: 'Event not found' });
    const regs = await tx.eventRegistration.findMany({ where: { eventId, status: 'confirmed' }, orderBy: { name: 'asc' }, take: 5000 });
    const [leads, given] = await Promise.all([
      tx.lead.findMany({ where: { id: { in: regs.map((r) => r.leadId).filter((x): x is string => !!x) } }, select: { id: true, customerId: true } }),
      tx.certificate.findMany({ where: { eventId, status: 'valid' }, select: { registrationId: true, seq: true } }),
    ]);
    const customer = new Map(leads.map((l) => [l.id, l.customerId]));
    const has = new Map(given.map((g) => [g.registrationId, certificateNumber(g.seq)]));
    return { title: e.title, people: regs.map((r) => ({ id: r.id, name: r.name, email: r.email, customerId: r.leadId ? customer.get(r.leadId) ?? null : null, ready: !!r.checkedInAt, note: r.checkedInAt ? 'Came' : 'Not checked in', certificate: has.get(r.id) ?? null })) };
  }

  /** Everyone who has or had access to the course. Ready = every lesson finished (a published course) or every class video watched to the end. */
  private async ofCourse(tx: Tx, packageId: string): Promise<{ title: string; people: Person[] }> {
    const p = await tx.package.findFirst({ where: { id: packageId, workspaceId: this.ws() }, select: { name: true } });
    if (!p) throw new NotFoundException({ code: 'COURSE_NOT_FOUND', message: 'Course not found' });
    const access = await tx.customerAccess.findMany({ where: { packageId, status: 'active', customer: { erasedAt: null } }, distinct: ['customerId'], take: 5000, select: { customer: { select: { id: true, name: true, email: true } } } });
    const videos = (await tx.classVideo.findMany({ where: { packageId, isArchived: false, OR: [{ source: { not: 'upload' } }, { uploadStatus: 'ready' }] }, select: { id: true } })).map((v) => v.id);
    const built = await tx.course.findFirst({ where: { packageId, isPublished: true }, include: COURSE_INCLUDE });
    const lessons = built ? lessonsOf(built) : [];
    const steps = built ? await stepsOf(tx, lessons, access.map((a) => a.customer.id)) : null;
    const [views, given] = await Promise.all([
      tx.videoView.findMany({ where: { videoId: { in: videos }, completedAt: { not: null } }, select: { videoId: true, customerId: true } }),
      tx.certificate.findMany({ where: { packageId, status: 'valid' }, select: { customerId: true, seq: true } }),
    ]);
    const watched = new Map<string, string[]>();
    for (const v of views) watched.set(v.customerId, [...(watched.get(v.customerId) ?? []), v.videoId]);
    const has = new Map(given.map((g) => [g.customerId, certificateNumber(g.seq)]));
    return {
      title: p.name,
      people: access.map(({ customer: c }) => {
        const pr = steps ? courseProgress(lessons.map((l) => l.id), [...steps(c.id).done]) : courseProgress(videos, watched.get(c.id) ?? []);
        return { id: c.id, name: c.name, email: c.email, customerId: c.id, ready: pr.finished, note: steps ? 'Finished {done} of {of} lessons' : pr.of ? 'Watched {done} of {of} videos' : 'No videos in this course', done: pr.done, of: pr.of, certificate: has.get(c.id) ?? null };
      }).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  private logo(tx: Tx) {
    return tx.portalSetting.findFirst({ where: { logoKey: { not: null } }, select: { id: true } });
  }
  private async design(tx: Tx, id: string) {
    const d = await tx.certificateDesign.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false } });
    if (!d) throw new NotFoundException({ code: 'DESIGN_NOT_FOUND', message: 'Certificate design not found' });
    return d;
  }
  private async certificate(tx: Tx, id: string) {
    const c = await tx.certificate.findFirst({ where: { id, workspaceId: this.ws() } });
    if (!c) throw new NotFoundException({ code: 'CERTIFICATE_NOT_FOUND', message: 'Certificate not found' });
    return c;
  }
  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
}

/** Routes of CertificatesController (Express). */
export const CertificatesRoutes = controller({ prefix: 'api/v1/certificates', feature: 'svc.certificates', create: (get) => new CertificatesController(get(DbService)) }, (r, c) => {
  r.get('options', { perm: MANAGE }, () => c.options());
  r.post('designs', { perm: MANAGE }, (req) => c.createDesign(req.body));
  r.put('designs/:id', { perm: MANAGE }, (req) => c.saveDesign(param(req, 'id'), req.body));
  r.delete('designs/:id', { perm: MANAGE }, (req) => c.archiveDesign(param(req, 'id')));
  r.get('people', { perm: MANAGE }, (req) => c.people(query(req) as { eventId?: string; packageId?: string }));
  r.post('give', { perm: MANAGE, status: 200 }, (req) => c.give(req.body));
  r.get('', { perm: MANAGE }, (req) => c.list(query(req)));
  r.post(':id/email', { perm: MANAGE, status: 200 }, (req) => c.resend(param(req, 'id')));
  r.post(':id/cancel', { perm: MANAGE, status: 200 }, (req) => c.revoke(param(req, 'id'), req.body));
});

/** The public check page a certificate's QR code opens: /certificate/<org>/<code>. No sign-in. */
export class PublicCertificatesController {
  constructor(private db: DbService) {}

  view(org: string, raw: string, ip: string) {
    return asTenantWith('module.events', this.db, org, (t) => {
      rateLimit(`certificate:${t.id}:${ip}`, 60);
      return this.db.tenant(async (tx) => {
        const code = cleanCertificateCode(raw);
        const c = code ? await tx.certificate.findUnique({ where: { code } }) : null;
        if (!c) throw new NotFoundException({ code: 'CERTIFICATE_NOT_FOUND', message: 'No certificate has this code' });
        // A cancelled one says only that: no name, course or reason.
        if (c.status !== 'valid') return { status: 'revoked' as const, organization: t.name, number: certificateNumber(c.seq) };
        const s = await tx.portalSetting.findFirst({ select: { logoKey: true } });
        return { status: 'valid' as const, ...(await certificateSheet(t, c, !!s?.logoKey)) };
      });
    });
  }

  logo(org: string, res: Response) {
    return asTenantWith('module.events', this.db, org, async () => {
      const s = await this.db.tenant((tx) => tx.portalSetting.findFirst({ select: { logoKey: true, logoType: true } }));
      if (!s?.logoKey || !s.logoType) throw new NotFoundException({ code: 'NO_LOGO', message: 'No logo' });
      res.setHeader('Content-Type', s.logoType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return new StreamableFile(await storage.get(s.logoKey));
    });
  }
}

/** Routes of PublicCertificatesController (Express). */
export const PublicCertificatesRoutes = controller({ prefix: 'public/certificates/:org', create: (get) => new PublicCertificatesController(get(DbService)) }, (r, c) => {
  r.get('logo', {}, (req, res) => c.logo(param(req, 'org'), res));
  r.get(':code', {}, (req) => c.view(param(req, 'org'), param(req, 'code'), req.ip as string));
});
