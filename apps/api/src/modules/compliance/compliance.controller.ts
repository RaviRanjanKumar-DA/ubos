import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { StreamableFile } from '../../http/streamable';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  ANNEX_A_CONTROLS, CONTROL_IDS, CONTROL_STATUSES, EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, INCIDENT_CATEGORIES, INCIDENT_SEVERITIES, INCIDENT_STATUSES,
  POLICY_TEMPLATES, RISK_TREATMENTS, evidenceType, incidentClocks, riskLevel, riskScore, safeFileName, toCsv,
  type ControlStatus, type IncidentCategory, type IncidentSeverity, type IncidentStatus,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { storage } from '../../common/storage';
import { rateLimit } from '../../common/rate-limit';
import { randomToken } from '../../auth/crypto';
import { activePeople, holdersOf } from './holders';
import { controller, param, query } from '../../http/router';

const VIEW = 'compliance.view';
const MANAGE = 'compliance.manage';
const ControlId = z.string().refine((x) => CONTROL_IDS.has(x), 'Unknown control');
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const When = z.string().datetime({ offset: true });
const Text = (max: number) => z.string().trim().max(max);
const noon = (d: string) => new Date(`${d}T12:00:00+05:30`);

const ControlBody = z.object({
  status: z.enum(Object.keys(CONTROL_STATUSES) as [ControlStatus, ...ControlStatus[]]),
  justification: Text(1000).nullable().optional(),
  notes: Text(4000).nullable().optional(),
  ownerId: z.string().uuid().nullable().optional(),
  reviewOn: Day.nullable().optional(),
}).strict();
const PolicyNew = z.union([
  z.object({ template: z.string().refine((k) => POLICY_TEMPLATES.some((t) => t.key === k), 'Unknown template') }).strict(),
  z.object({ title: Text(120).min(3), body: Text(50_000).min(10) }).strict(),
]);
const PolicyDraft = z.object({
  title: Text(120).min(3).optional(), body: Text(50_000).min(10).optional(), requireAck: z.boolean().optional(),
  reviewOn: Day.nullable().optional(), controlIds: z.array(ControlId).max(30).optional(),
}).strict();
const Ack = z.object({ version: z.number().int().min(1) }).strict();
const LinkEvidence = z.object({
  kind: z.enum(['link', 'note']), title: Text(160).min(2),
  url: z.string().trim().max(600).url().refine((u) => u.startsWith('https://'), 'Use an https:// address').optional(),
  note: Text(4000).optional(), controlIds: z.array(ControlId).max(20).default([]),
  incidentId: z.string().uuid().optional(), drillId: z.string().uuid().optional(),
}).strict().refine((x) => (x.kind === 'link' ? !!x.url : !!x.note), 'A link needs an address; a note needs text');
const FileQuery = z.object({
  title: Text(160).min(2), fileName: z.string().min(1).max(200), controlIds: z.string().max(400).optional(),
  incidentId: z.string().uuid().optional(), drillId: z.string().uuid().optional(),
});
const Report = z.object({
  title: Text(160).min(5), description: Text(5000).min(10),
  category: z.enum(Object.keys(INCIDENT_CATEGORIES) as [IncidentCategory, ...IncidentCategory[]]),
  detectedAt: When.optional(),
}).strict();
const IncidentPatch = z.object({
  title: Text(160).min(5).optional(),
  severity: z.enum(Object.keys(INCIDENT_SEVERITIES) as [IncidentSeverity, ...IncidentSeverity[]]).optional(),
  status: z.enum(Object.keys(INCIDENT_STATUSES) as [IncidentStatus, ...IncidentStatus[]]).optional(),
  category: z.enum(Object.keys(INCIDENT_CATEGORIES) as [IncidentCategory, ...IncidentCategory[]]).optional(),
  ownerId: z.string().uuid().nullable().optional(),
  detectedAt: When.optional(),
  certInReportable: z.boolean().optional(), certInReportedAt: When.nullable().optional(), certInReference: Text(80).nullable().optional(),
  personalData: z.boolean().optional(), affectedCount: z.number().int().min(0).max(100_000_000).nullable().optional(),
  dpbNotifiedAt: When.nullable().optional(), peopleNotifiedAt: When.nullable().optional(),
  rootCause: Text(4000).nullable().optional(), lessons: Text(4000).nullable().optional(),
}).strict();
const Note = z.object({ text: Text(4000).min(2) }).strict();
const RiskBody = z.object({
  title: Text(160).min(3), asset: Text(160).nullable().optional(), threat: Text(300).nullable().optional(),
  likelihood: z.number().int().min(1).max(5), impact: z.number().int().min(1).max(5),
  treatment: z.enum(Object.keys(RISK_TREATMENTS) as [keyof typeof RISK_TREATMENTS, ...(keyof typeof RISK_TREATMENTS)[]]).default('mitigate'),
  plan: Text(4000).nullable().optional(),
  residualLikelihood: z.number().int().min(1).max(5).nullable().optional(), residualImpact: z.number().int().min(1).max(5).nullable().optional(),
  status: z.enum(['open', 'treated', 'closed']).default('open'),
  ownerId: z.string().uuid().nullable().optional(), controlIds: z.array(ControlId).max(20).default([]), reviewOn: Day.nullable().optional(),
}).strict();
const DrillBody = z.object({
  performedOn: Day, scope: Text(300).min(3), source: Text(300).min(3), success: z.boolean(),
  minutes: z.number().int().min(0).max(100_000).nullable().optional(), notes: Text(4000).nullable().optional(),
}).strict();

function readBody(req: Request, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) { req.destroy(); reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Choose a file under 10 MB' })); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

async function activeUser(tx: Tx, id: string | null | undefined) {
  if (!id) return null;
  const u = await tx.user.findFirst({ where: { id, isActive: true }, select: { id: true } });
  if (!u) throw new BadRequestException({ code: 'INVALID_OWNER', message: 'Choose an active person of this organization' });
  return u.id;
}
async function names(tx: Tx, ids: (string | null | undefined)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  return new Map((await tx.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

/** Compliance (6.9): ISO 27001 Annex A register, policies, evidence, incidents, risks and restore drills. */
export class ComplianceController {
  constructor(private db: DbService) {}

  overview() {
    return this.db.tenant(async (tx) => {
      const [controls, policies, incidents, risks, drill, people] = await Promise.all([
        tx.complianceControl.findMany({ select: { status: true } }),
        tx.compliancePolicy.findMany({ where: { archivedAt: null, version: { gt: 0 } }, select: { id: true, version: true, requireAck: true } }),
        tx.securityIncident.findMany({ where: { status: { not: 'closed' } }, select: { detectedAt: true, certInReportable: true, certInReportedAt: true, personalData: true, dpbNotifiedAt: true } }),
        tx.complianceRisk.findMany({ where: { status: { not: 'closed' } }, select: { likelihood: true, impact: true } }),
        tx.restoreDrill.findFirst({ where: { success: true }, orderBy: { performedAt: 'desc' }, select: { performedAt: true, minutes: true } }),
        tx.user.count({ where: { isActive: true } }),
      ]);
      const byStatus = Object.fromEntries(Object.keys(CONTROL_STATUSES).map((s) => [s, 0])) as Record<ControlStatus, number>;
      for (const c of controls) byStatus[c.status as ControlStatus] += 1;
      byStatus.not_started += ANNEX_A_CONTROLS.length - controls.length;
      const ackNeeded = policies.filter((p) => p.requireAck);
      const acks = ackNeeded.length ? await tx.policyAck.groupBy({ by: ['policyId', 'version'], where: { OR: ackNeeded.map((p) => ({ policyId: p.id, version: p.version })) }, _count: { _all: true } }) : [];
      const ackPct = ackNeeded.length && people ? Math.round((acks.reduce((s, a) => s + a._count._all, 0) / (ackNeeded.length * people)) * 100) : null;
      const overdue = incidents.filter((i) => { const c = incidentClocks(i); return (c.certIn && !c.certIn.done && c.certIn.late) || (c.dpb && !c.dpb.done && c.dpb.late); }).length;
      const levels = { low: 0, medium: 0, high: 0, critical: 0 };
      for (const r of risks) levels[riskLevel(riskScore(r.likelihood, r.impact))] += 1;
      return { controls: { total: ANNEX_A_CONTROLS.length, ...byStatus }, policies: { published: policies.length, ackPct }, incidents: { open: incidents.length, overdue }, risks: levels, lastDrill: drill };
    });
  }

  // ── Controls (Statement of Applicability) ──

  controls() {
    return this.db.tenant(async (tx) => {
      const rows = new Map((await tx.complianceControl.findMany()).map((r) => [r.controlId, r]));
      const ev = await tx.complianceEvidence.findMany({ where: { controlIds: { isEmpty: false } }, select: { controlIds: true } });
      const evCount = new Map<string, number>();
      for (const e of ev) for (const c of e.controlIds) evCount.set(c, (evCount.get(c) ?? 0) + 1);
      const who = await names(tx, [...rows.values()].map((r) => r.ownerId));
      return ANNEX_A_CONTROLS.map((c) => {
        const r = rows.get(c.id);
        return { ...c, status: r?.status ?? 'not_started', justification: r?.justification ?? null, notes: r?.notes ?? null, owner: r?.ownerId ? { id: r.ownerId, name: who.get(r.ownerId) ?? '?' } : null, reviewAt: r?.reviewAt ?? null, updatedAt: r?.updatedAt ?? null, evidence: evCount.get(c.id) ?? 0 };
      });
    });
  }

  saveControl(controlId: string, body: unknown) {
    if (!CONTROL_IDS.has(controlId)) throw new NotFoundException({ code: 'CONTROL_NOT_FOUND', message: 'Unknown control' });
    const input = parse(ControlBody, body);
    if (input.status === 'not_applicable' && !input.justification) throw new BadRequestException({ code: 'JUSTIFICATION_REQUIRED', message: 'Say why this control does not apply (the auditor reads it)' });
    return this.db.tenant(async (tx) => {
      const ownerId = input.ownerId === undefined ? undefined : await activeUser(tx, input.ownerId);
      const data = { status: input.status, justification: input.justification ?? null, notes: input.notes ?? null, ...(ownerId !== undefined ? { ownerId } : {}), reviewAt: input.reviewOn ? noon(input.reviewOn) : null, updatedById: auth().userId };
      const old = await tx.complianceControl.findUnique({ where: { tenantId_controlId: { tenantId: tenantId(), controlId } } });
      const saved = await tx.complianceControl.upsert({ where: { tenantId_controlId: { tenantId: tenantId(), controlId } }, create: { tenantId: tenantId(), controlId, ...data }, update: data });
      await this.db.audit(tx, { entity: 'compliance_control', entityId: controlId, action: 'compliance.control_updated', oldValue: old ? { status: old.status } : null, newValue: { status: saved.status, ownerId: saved.ownerId } });
      return saved;
    });
  }

  async exportSoa() {
    const list = await this.controls();
    return toCsv([
      ['Control', 'Title', 'Theme', 'Applicable', 'Status', 'Justification', 'Owner', 'Review by', 'Evidence items', 'Provided by UBOS'],
      ...list.map((c) => [c.id, c.title, c.theme, c.status === 'not_applicable' ? 'No' : 'Yes', CONTROL_STATUSES[c.status as ControlStatus], c.justification, c.owner?.name, c.reviewAt ? c.reviewAt.toISOString().slice(0, 10) : '', c.evidence, c.ubos ?? '']),
    ]);
  }

  // ── Policies ──

  policies() {
    return this.db.tenant(async (tx) => {
      const list = await tx.compliancePolicy.findMany({ where: { archivedAt: null }, orderBy: { title: 'asc' } });
      const people = await tx.user.count({ where: { isActive: true } });
      const acks = list.length ? await tx.policyAck.groupBy({ by: ['policyId', 'version'], where: { policyId: { in: list.map((p) => p.id) } }, _count: { _all: true } }) : [];
      const used = new Set(list.map((p) => p.key));
      return {
        policies: list.map((p) => ({
          id: p.id, key: p.key, title: p.title, version: p.version, publishedAt: p.publishedAt, requireAck: p.requireAck, reviewAt: p.reviewAt, controlIds: p.controlIds,
          hasDraft: p.draftBody !== null || p.draftTitle !== null,
          acknowledged: acks.find((a) => a.policyId === p.id && a.version === p.version)?._count._all ?? 0, people,
        })),
        templates: POLICY_TEMPLATES.filter((t) => !used.has(t.key)).map((t) => ({ key: t.key, title: t.title, controls: t.controls })),
      };
    });
  }

  newPolicy(body: unknown) {
    const input = parse(PolicyNew, body);
    return this.db.tenant(async (tx) => {
      const t = 'template' in input ? POLICY_TEMPLATES.find((x) => x.key === input.template)! : null;
      const key = t ? t.key : `custom_${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x').toLowerCase()}`;
      if (t && await tx.compliancePolicy.findUnique({ where: { tenantId_key: { tenantId: tenantId(), key } } })) throw new ConflictException({ code: 'POLICY_EXISTS', message: 'This policy is already in your list' });
      const title = t ? t.title : (input as { title: string }).title;
      const text = t ? t.body : (input as { body: string }).body;
      const p = await tx.compliancePolicy.create({ data: { tenantId: tenantId(), key, title, body: '', draftTitle: title, draftBody: text, controlIds: t?.controls ?? [] } });
      await this.db.audit(tx, { entity: 'compliance_policy', entityId: p.id, action: 'compliance.policy_created', newValue: { key, title } });
      return { id: p.id };
    });
  }

  private async policy(tx: Tx, id: string) {
    const p = await tx.compliancePolicy.findFirst({ where: { id, archivedAt: null } });
    if (!p) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Policy not found' });
    return p;
  }

  onePolicy(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.policy(tx, id);
      const acks = p.version ? await tx.policyAck.findMany({ where: { policyId: id, version: p.version }, select: { userId: true, ackAt: true } }) : [];
      const people = await tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 5000 });
      const done = new Map(acks.map((a) => [a.userId, a.ackAt]));
      return {
        id: p.id, key: p.key, title: p.title, body: p.body, version: p.version, publishedAt: p.publishedAt, requireAck: p.requireAck, reviewAt: p.reviewAt, controlIds: p.controlIds,
        draft: p.draftBody !== null || p.draftTitle !== null ? { title: p.draftTitle ?? p.title, body: p.draftBody ?? p.body } : null,
        acknowledged: people.filter((u) => done.has(u.id)).map((u) => ({ ...u, at: done.get(u.id) })),
        pending: p.version && p.requireAck ? people.filter((u) => !done.has(u.id)) : [],
      };
    });
  }

  editPolicy(id: string, body: unknown) {
    const input = parse(PolicyDraft, body);
    return this.db.tenant(async (tx) => {
      const p = await this.policy(tx, id);
      await tx.compliancePolicy.update({ where: { id }, data: {
        ...(input.title !== undefined ? { draftTitle: input.title, draftBody: p.draftBody ?? p.body } : {}),
        ...(input.body !== undefined ? { draftBody: input.body, draftTitle: p.draftTitle ?? p.title } : {}),
        ...(input.requireAck !== undefined ? { requireAck: input.requireAck } : {}),
        ...(input.reviewOn !== undefined ? { reviewAt: input.reviewOn ? noon(input.reviewOn) : null } : {}),
        ...(input.controlIds ? { controlIds: input.controlIds } : {}),
      } });
      await this.db.audit(tx, { entity: 'compliance_policy', entityId: id, action: 'compliance.policy_edited', newValue: { fields: Object.keys(input) } });
      return { ok: true };
    });
  }

  /** A new version: staff are asked to read and acknowledge it again. */
  publish(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.policy(tx, id);
      if (p.draftBody === null && p.draftTitle === null) throw new BadRequestException({ code: 'NOTHING_TO_PUBLISH', message: 'There are no changes to publish' });
      const done = await tx.compliancePolicy.updateMany({ where: { id, version: p.version }, data: { title: p.draftTitle ?? p.title, body: p.draftBody ?? p.body, draftTitle: null, draftBody: null, version: p.version + 1, publishedAt: new Date(), publishedById: auth().userId, reviewAt: p.reviewAt ?? new Date(Date.now() + 365 * 86_400_000) } });
      if (!done.count) throw new ConflictException({ code: 'CHANGED_MEANWHILE', message: 'Someone else published it just now; reload' });
      if (p.requireAck) {
        const people = await tx.user.findMany({ where: { isActive: true }, select: { id: true }, take: 5000 });
        await notify(tx, people.map((u) => u.id), { type: 'policy', title: `Please read: ${p.draftTitle ?? p.title}`, body: 'A company policy was published or updated. Read it and confirm in My Security.', link: '/app/security#policies' });
      }
      await this.db.audit(tx, { entity: 'compliance_policy', entityId: id, action: 'compliance.policy_published', newValue: { version: p.version + 1, title: p.draftTitle ?? p.title } });
      return { version: p.version + 1 };
    });
  }

  discard(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.policy(tx, id);
      if (!p.version) throw new BadRequestException({ code: 'NEVER_PUBLISHED', message: 'Archive it instead: it was never published' });
      await tx.compliancePolicy.update({ where: { id }, data: { draftBody: null, draftTitle: null } });
      return { ok: true };
    });
  }

  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.policy(tx, id);
      await tx.compliancePolicy.update({ where: { id }, data: { archivedAt: new Date(), key: `${p.key}~${Date.now()}` } });
      await this.db.audit(tx, { entity: 'compliance_policy', entityId: id, action: 'compliance.policy_archived', newValue: { title: p.title, version: p.version } });
      return { ok: true };
    });
  }

  // ── Evidence ──

  evidence(controlId?: string, incidentId?: string, drillId?: string) {
    if (controlId && !CONTROL_IDS.has(controlId)) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Unknown control' });
    for (const x of [incidentId, drillId]) if (x && !z.string().uuid().safeParse(x).success) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid id' });
    return this.db.tenant(async (tx) => {
      const where: Prisma.ComplianceEvidenceWhereInput = { ...(controlId ? { controlIds: { has: controlId } } : {}), ...(incidentId ? { incidentId } : {}), ...(drillId ? { drillId } : {}) };
      const list = await tx.complianceEvidence.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, select: { id: true, title: true, kind: true, controlIds: true, incidentId: true, drillId: true, fileName: true, mime: true, size: true, sha256: true, url: true, note: true, createdById: true, createdAt: true } });
      const who = await names(tx, list.map((e) => e.createdById));
      return list.map((e) => ({ ...e, by: who.get(e.createdById) ?? '?' }));
    });
  }

  private async links(tx: Tx, incidentId?: string, drillId?: string) {
    if (incidentId && !(await tx.securityIncident.findUnique({ where: { id: incidentId }, select: { id: true } }))) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'Incident not found' });
    if (drillId && !(await tx.restoreDrill.findUnique({ where: { id: drillId }, select: { id: true } }))) throw new NotFoundException({ code: 'DRILL_NOT_FOUND', message: 'Restore drill not found' });
  }

  addEvidence(body: unknown) {
    const input = parse(LinkEvidence, body);
    return this.db.tenant(async (tx) => {
      await this.links(tx, input.incidentId, input.drillId);
      const e = await tx.complianceEvidence.create({ data: { tenantId: tenantId(), title: input.title, kind: input.kind, url: input.kind === 'link' ? input.url : null, note: input.kind === 'note' ? input.note : null, controlIds: input.controlIds, incidentId: input.incidentId ?? null, drillId: input.drillId ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'compliance_evidence', entityId: e.id, action: 'compliance.evidence_added', newValue: { kind: e.kind, title: e.title, controlIds: e.controlIds } });
      return { id: e.id };
    });
  }

  /** Raw file body (application/octet-stream); the name and links come in the query. Stored encrypted. */
  async addFile(query: unknown, req: Request) {
    const q = parse(FileQuery, query);
    const controlIds = (q.controlIds ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (controlIds.length > 20 || controlIds.some((c) => !CONTROL_IDS.has(c))) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Unknown control' });
    rateLimit(`evidence:${tenantId()}`, 30);
    const data = await readBody(req, EVIDENCE_MAX_BYTES);
    if (!data.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'The file is empty' });
    const ext = evidenceType(q.fileName, data.subarray(0, 512));
    if (!ext) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Choose a PDF, PNG, JPG, Word, Excel, CSV or text file (its contents must match its type)' });
    await this.db.tenant((tx) => this.links(tx, q.incidentId, q.drillId));
    const key = `${tenantId()}/compliance/${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    return this.db.tenant(async (tx) => {
      const base = safeFileName(q.fileName).replace(/\.[A-Za-z0-9]{2,5}$/, '');
      const e = await tx.complianceEvidence.create({ data: { tenantId: tenantId(), title: q.title, kind: 'file', storageKey: key, fileName: `${base}.${ext}`, mime: EVIDENCE_TYPES[ext].mime, size: data.length, sha256: createHash('sha256').update(data).digest('hex'), controlIds, incidentId: q.incidentId ?? null, drillId: q.drillId ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'compliance_evidence', entityId: e.id, action: 'compliance.evidence_added', newValue: { kind: 'file', title: e.title, fileName: e.fileName, sha256: e.sha256, controlIds } });
      return { id: e.id, fileName: e.fileName, sha256: e.sha256 };
    });
  }

  async file(id: string, res: Response) {
    const e = await this.db.tenant(async (tx) => {
      const x = await tx.complianceEvidence.findFirst({ where: { id, kind: 'file' } });
      if (!x?.storageKey) throw new NotFoundException({ code: 'EVIDENCE_NOT_FOUND', message: 'File not found' });
      await this.db.audit(tx, { entity: 'compliance_evidence', entityId: id, action: 'compliance.evidence_opened', newValue: { fileName: x.fileName } });
      return x;
    });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(await storage.get(e.storageKey!), { type: e.mime ?? 'application/octet-stream', disposition: `attachment; filename="${safeFileName(e.fileName ?? 'evidence')}"` });
  }

  async removeEvidence(id: string) {
    const e = await this.db.tenant(async (tx) => {
      const x = await tx.complianceEvidence.findUnique({ where: { id } });
      if (!x) throw new NotFoundException({ code: 'EVIDENCE_NOT_FOUND', message: 'Evidence not found' });
      await tx.complianceEvidence.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'compliance_evidence', entityId: id, action: 'compliance.evidence_removed', oldValue: { title: x.title, kind: x.kind, fileName: x.fileName, sha256: x.sha256 } });
      return x;
    });
    if (e.storageKey) await storage.remove(e.storageKey);
    return { ok: true };
  }

  // ── Incidents ──

  incidents(status?: string) {
    if (status && status !== 'open' && !(status in INCIDENT_STATUSES)) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Unknown status' });
    return this.db.tenant(async (tx) => {
      const list = await tx.securityIncident.findMany({ where: status === 'open' ? { status: { not: 'closed' } } : status ? { status } : {}, orderBy: { detectedAt: 'desc' }, take: 300 });
      const who = await names(tx, list.flatMap((i) => [i.ownerId, i.reportedById]));
      return list.map((i) => ({ id: i.id, number: i.number, title: i.title, category: i.category, severity: i.severity, status: i.status, detectedAt: i.detectedAt, owner: i.ownerId ? who.get(i.ownerId) ?? '?' : null, reportedBy: who.get(i.reportedById) ?? '?', personalData: i.personalData, certInReportable: i.certInReportable, clocks: incidentClocks(i), closedAt: i.closedAt }));
    });
  }

  incident(id: string) {
    return this.db.tenant(async (tx) => {
      const i = await tx.securityIncident.findUnique({ where: { id } });
      if (!i) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'Incident not found' });
      const notes = await tx.incidentNote.findMany({ where: { incidentId: id }, orderBy: { createdAt: 'asc' }, take: 500 });
      const who = await names(tx, [i.ownerId, i.reportedById, ...notes.map((n) => n.userId)]);
      return { ...i, owner: i.ownerId ? { id: i.ownerId, name: who.get(i.ownerId) ?? '?' } : null, reportedBy: who.get(i.reportedById) ?? '?', clocks: incidentClocks(i), notes: notes.map((n) => ({ id: n.id, kind: n.kind, text: n.text, at: n.createdAt, by: who.get(n.userId) ?? '?' })) };
    });
  }

  updateIncident(id: string, body: unknown) {
    const input = parse(IncidentPatch, body);
    return this.db.tenant(async (tx) => {
      const i = await tx.securityIncident.findUnique({ where: { id } });
      if (!i) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'Incident not found' });
      const next = { ...i, ...input };
      if (input.status === 'closed' && !(next.rootCause && next.rootCause.length >= 10)) throw new BadRequestException({ code: 'ROOT_CAUSE_REQUIRED', message: 'Write the root cause before closing the incident' });
      const detected = input.detectedAt ? new Date(input.detectedAt) : i.detectedAt;
      if (detected.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The time noticed cannot be in the future' });
      for (const [k, v] of [['certInReportedAt', input.certInReportedAt], ['dpbNotifiedAt', input.dpbNotifiedAt], ['peopleNotifiedAt', input.peopleNotifiedAt]] as const) {
        if (v && (new Date(v).getTime() < detected.getTime() - 60_000 || new Date(v).getTime() > Date.now() + 5 * 60_000)) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: `${k}: between the time noticed and now` });
      }
      const ownerId = input.ownerId === undefined ? undefined : await activeUser(tx, input.ownerId);
      const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(v) : null);
      const data: Prisma.SecurityIncidentUpdateInput = {
        ...input, ...(ownerId !== undefined ? { ownerId } : {}), detectedAt: detected,
        certInReportedAt: toDate(input.certInReportedAt), dpbNotifiedAt: toDate(input.dpbNotifiedAt), peopleNotifiedAt: toDate(input.peopleNotifiedAt),
        ...(input.status === 'closed' && i.status !== 'closed' ? { closedAt: new Date() } : input.status && input.status !== 'closed' ? { closedAt: null } : {}),
      };
      const saved = await tx.securityIncident.update({ where: { id }, data });
      const changes: string[] = [];
      if (input.status && input.status !== i.status) changes.push(`Status: ${INCIDENT_STATUSES[input.status]}`);
      if (input.severity && input.severity !== i.severity) changes.push(`Severity: ${INCIDENT_SEVERITIES[input.severity]}`);
      if (input.certInReportedAt && !i.certInReportedAt) changes.push('Reported to CERT-In');
      if (input.dpbNotifiedAt && !i.dpbNotifiedAt) changes.push('Data Protection Board notified');
      if (input.peopleNotifiedAt && !i.peopleNotifiedAt) changes.push('Affected people notified');
      if (changes.length) await tx.incidentNote.create({ data: { tenantId: tenantId(), incidentId: id, userId: auth().userId, kind: 'status', text: changes.join(' · ') } });
      if (ownerId && ownerId !== i.ownerId) await notify(tx, [ownerId], { type: 'incident', title: `Security incident #${i.number} is yours`, body: i.title, link: `/app/compliance?incident=${id}` });
      await this.db.audit(tx, { entity: 'security_incident', entityId: id, action: 'compliance.incident_updated', oldValue: { status: i.status, severity: i.severity }, newValue: { status: saved.status, severity: saved.severity, fields: Object.keys(input) } });
      return { ...saved, clocks: incidentClocks(saved) };
    });
  }

  note(id: string, body: unknown) {
    const input = parse(Note, body);
    return this.db.tenant(async (tx) => {
      if (!(await tx.securityIncident.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException({ code: 'INCIDENT_NOT_FOUND', message: 'Incident not found' });
      const n = await tx.incidentNote.create({ data: { tenantId: tenantId(), incidentId: id, userId: auth().userId, text: input.text } });
      await this.db.audit(tx, { entity: 'security_incident', entityId: id, action: 'compliance.incident_note' });
      return { id: n.id };
    });
  }

  // ── Risks ──

  risks() {
    return this.db.tenant(async (tx) => {
      const list = await tx.complianceRisk.findMany({ orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }], take: 500 });
      const who = await names(tx, list.map((r) => r.ownerId));
      return list.map((r) => {
        const score = riskScore(r.likelihood, r.impact);
        const residual = r.residualLikelihood && r.residualImpact ? riskScore(r.residualLikelihood, r.residualImpact) : null;
        return { ...r, score, level: riskLevel(score), residual, residualLevel: residual ? riskLevel(residual) : null, owner: r.ownerId ? { id: r.ownerId, name: who.get(r.ownerId) ?? '?' } : null };
      }).sort((a, b) => (a.status === 'closed' ? 1 : 0) - (b.status === 'closed' ? 1 : 0) || b.score - a.score);
    });
  }

  addRisk(body: unknown) {
    const input = parse(RiskBody, body);
    return this.db.tenant(async (tx) => {
      const ownerId = await activeUser(tx, input.ownerId);
      const { reviewOn, ...rest } = input;
      const r = await tx.complianceRisk.create({ data: { ...rest, ownerId, tenantId: tenantId(), reviewAt: reviewOn ? noon(reviewOn) : null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'compliance_risk', entityId: r.id, action: 'compliance.risk_added', newValue: { title: r.title, score: riskScore(r.likelihood, r.impact) } });
      return { id: r.id };
    });
  }

  saveRisk(id: string, body: unknown) {
    const input = parse(RiskBody, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.complianceRisk.findUnique({ where: { id } });
      if (!old) throw new NotFoundException({ code: 'RISK_NOT_FOUND', message: 'Risk not found' });
      const ownerId = await activeUser(tx, input.ownerId);
      const { reviewOn, ...rest } = input;
      await tx.complianceRisk.update({ where: { id }, data: { ...rest, ownerId, reviewAt: reviewOn ? noon(reviewOn) : null } });
      await this.db.audit(tx, { entity: 'compliance_risk', entityId: id, action: 'compliance.risk_updated', oldValue: { score: riskScore(old.likelihood, old.impact), status: old.status }, newValue: { score: riskScore(input.likelihood, input.impact), status: input.status } });
      return { ok: true };
    });
  }

  // ── Restore drills ──

  drills() {
    return this.db.tenant(async (tx) => {
      const list = await tx.restoreDrill.findMany({ orderBy: { performedAt: 'desc' }, take: 200 });
      const who = await names(tx, list.map((d) => d.createdById));
      return list.map((d) => ({ ...d, by: who.get(d.createdById) ?? '?' }));
    });
  }

  addDrill(body: unknown) {
    const input = parse(DrillBody, body);
    const at = noon(input.performedOn);
    if (at.getTime() > Date.now() + 86_400_000) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A drill cannot be in the future' });
    return this.db.tenant(async (tx) => {
      const d = await tx.restoreDrill.create({ data: { tenantId: tenantId(), performedAt: at, scope: input.scope, source: input.source, success: input.success, minutes: input.minutes ?? null, notes: input.notes ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'restore_drill', entityId: d.id, action: 'compliance.restore_drill_recorded', newValue: { success: d.success, minutes: d.minutes } });
      return { id: d.id };
    });
  }

  people() {
    return this.db.tenant((tx) => tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 5000 }));
  }
}

/** Routes of ComplianceController (Express). */
export const ComplianceRoutes = controller({ prefix: 'api/v1/compliance', create: (get) => new ComplianceController(get(DbService)) }, (r, c) => {
  r.get('overview', { perm: VIEW, minScope: 'ORGANIZATION' }, () => c.overview());
  r.get('controls', { perm: VIEW, minScope: 'ORGANIZATION' }, () => c.controls());
  r.put('controls/:controlId', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.saveControl(param(req, 'controlId'), req.body));
  r.get('controls/export', { perm: VIEW, minScope: 'ORGANIZATION', headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="statement-of-applicability.csv"', 'Cache-Control': 'private, no-store' } }, () => c.exportSoa());
  r.get('policies', { perm: VIEW, minScope: 'ORGANIZATION' }, () => c.policies());
  r.post('policies', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.newPolicy(req.body));
  r.get('policies/:id', { perm: VIEW, minScope: 'ORGANIZATION' }, (req) => c.onePolicy(param(req, 'id')));
  r.patch('policies/:id', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.editPolicy(param(req, 'id'), req.body));
  r.post('policies/:id/publish', { perm: MANAGE, minScope: 'ORGANIZATION', status: 200 }, (req) => c.publish(param(req, 'id')));
  r.post('policies/:id/discard', { perm: MANAGE, minScope: 'ORGANIZATION', status: 200 }, (req) => c.discard(param(req, 'id')));
  r.post('policies/:id/archive', { perm: MANAGE, minScope: 'ORGANIZATION', status: 200 }, (req) => c.archive(param(req, 'id')));
  r.get('evidence', { perm: VIEW, minScope: 'ORGANIZATION' }, (req) => c.evidence(query(req, 'controlId'), query(req, 'incidentId'), query(req, 'drillId')));
  r.post('evidence', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.addEvidence(req.body));
  r.post('evidence/file', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.addFile(query(req), req));
  r.get('evidence/:id/file', { perm: VIEW, minScope: 'ORGANIZATION' }, (req, res) => c.file(param(req, 'id'), res));
  r.delete('evidence/:id', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.removeEvidence(param(req, 'id')));
  r.get('incidents', { perm: VIEW, minScope: 'ORGANIZATION' }, (req) => c.incidents(query(req, 'status')));
  r.get('incidents/:id', { perm: VIEW, minScope: 'ORGANIZATION' }, (req) => c.incident(param(req, 'id')));
  r.patch('incidents/:id', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.updateIncident(param(req, 'id'), req.body));
  r.post('incidents/:id/notes', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.note(param(req, 'id'), req.body));
  r.get('risks', { perm: VIEW, minScope: 'ORGANIZATION' }, () => c.risks());
  r.post('risks', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.addRisk(req.body));
  r.put('risks/:id', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.saveRisk(param(req, 'id'), req.body));
  r.get('drills', { perm: VIEW, minScope: 'ORGANIZATION' }, () => c.drills());
  r.post('drills', { perm: MANAGE, minScope: 'ORGANIZATION' }, (req) => c.addDrill(req.body));
  r.get('people', { perm: VIEW, minScope: 'ORGANIZATION' }, () => c.people());
});

/** Every signed-in person: company policies to read, and reporting a security concern (A.6.8). */
export class MyComplianceController {
  constructor(private db: DbService) {}

  myPolicies() {
    return this.db.tenant(async (tx) => {
      const list = await tx.compliancePolicy.findMany({ where: { archivedAt: null, version: { gt: 0 } }, orderBy: { title: 'asc' }, select: { id: true, title: true, body: true, version: true, publishedAt: true, requireAck: true } });
      const mine = await tx.policyAck.findMany({ where: { userId: auth().userId, policyId: { in: list.map((p) => p.id) } }, select: { policyId: true, version: true, ackAt: true } });
      return list.map((p) => {
        const a = mine.find((x) => x.policyId === p.id && x.version === p.version);
        return { ...p, acknowledgedAt: a?.ackAt ?? null };
      });
    });
  }

  acknowledge(id: string, body: unknown, req: Request) {
    const input = parse(Ack, body);
    return this.db.tenant(async (tx) => {
      const p = await tx.compliancePolicy.findFirst({ where: { id, archivedAt: null, version: { gt: 0 } } });
      if (!p) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Policy not found' });
      if (p.version !== input.version) throw new ConflictException({ code: 'POLICY_CHANGED', message: 'This policy was updated; read the new version' });
      await tx.policyAck.upsert({ where: { policyId_version_userId: { policyId: id, version: p.version, userId: auth().userId } }, create: { tenantId: tenantId(), policyId: id, version: p.version, userId: auth().userId, ip: req.ip ?? null }, update: {} });
      await this.db.audit(tx, { entity: 'compliance_policy', entityId: id, action: 'compliance.policy_acknowledged', newValue: { version: p.version } });
      return { ok: true };
    });
  }

  report(body: unknown) {
    const input = parse(Report, body);
    rateLimit(`incident-report:${auth().userId}`, 5);
    const detectedAt = input.detectedAt ? new Date(input.detectedAt) : new Date();
    if (detectedAt.getTime() > Date.now() + 5 * 60_000 || detectedAt.getTime() < Date.now() - 365 * 86_400_000) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'When did you notice it? (within the last year)' });
    return this.db.tenant(async (tx) => {
      // Numbers are per organization; the lock keeps two reports at the same moment from taking the same number.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`incident:${tenantId()}`}))`;
      const last = await tx.securityIncident.findFirst({ orderBy: { number: 'desc' }, select: { number: true } });
      const number = (last?.number ?? 0) + 1;
      const i = await tx.securityIncident.create({ data: { tenantId: tenantId(), number, title: input.title, description: input.description, category: input.category, detectedAt, reportedById: auth().userId, personalData: input.category === 'data_leak' || input.category === 'lost_device' } });
      await tx.incidentNote.create({ data: { tenantId: tenantId(), incidentId: i.id, userId: auth().userId, kind: 'status', text: 'Reported' } });
      const managers = holdersOf(await activePeople(tx), ['compliance.manage']).map((p) => p.id);
      await notify(tx, managers, { type: 'incident', title: `Security concern #${number}: ${input.title}`, body: 'Check it now: a reportable cyber incident must reach CERT-In within 6 hours.', link: `/app/compliance?incident=${i.id}` });
      await this.db.audit(tx, { entity: 'security_incident', entityId: i.id, action: 'compliance.incident_reported', newValue: { number, category: i.category } });
      return { number };
    });
  }
}

/** Routes of MyComplianceController (Express). */
export const MyComplianceRoutes = controller({ prefix: 'api/v1/me', create: (get) => new MyComplianceController(get(DbService)) }, (r, c) => {
  r.get('policies', {}, () => c.myPolicies());
  r.post('policies/:id/acknowledge', { status: 200 }, (req) => c.acknowledge(param(req, 'id'), req.body, req));
  r.post('security-concerns', {}, (req) => c.report(req.body));
});

