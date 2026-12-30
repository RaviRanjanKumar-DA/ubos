import { randomUUID } from 'crypto';
import type { Request } from 'express';
import type { Prisma, Tx } from '@ubos/database';
import {
  BULK_FIELDS, FILL, fitsType, isMediaHeader, readMetaTemplate, WA_HEADER_FILES, WA_LIMITS, waBlanks, waCannotSend, waComponents, waFile, waStatus, waTemplateProblems, type MetaTemplate, type WaExtras,
} from '@ubos/shared';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { controller, param, query } from '../../http/router';
import { graphCall, graphSample } from '../whatsapp/graph';
import { WhatsAppService, type MessageTemplate } from '../whatsapp/whatsapp.service';

const Fill = z.string().regex(FILL, 'Choose what fills each blank');
const Text = (max: number) => z.string().trim().max(max);
const Extras = z.object({
  header: z.object({ format: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT']), text: Text(200).optional(), example: Text(60).optional(), fill: Fill.optional() }).optional(),
  footer: Text(200).optional(), examples: z.array(Text(200)).max(20).optional(),
  buttons: z.array(z.object({ type: z.enum(['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'COPY_CODE']), text: Text(60), url: Text(WA_LIMITS.url).optional(), phone: Text(20).optional(), example: Text(200).optional(), fill: Fill.optional() })).max(WA_LIMITS.buttons).optional(),
});
const Body = z.object({
  name: Text(512).regex(/^[a-z0-9_]+$/, 'Use small letters, digits and _'), language: Text(8).regex(/^[a-z]{2,3}(_[A-Z]{2})?$/), category: z.enum(['marketing', 'utility']),
  body: Text(2000).min(1), variables: z.array(Fill).max(20).default([]), extras: Extras.default({}),
});
const Fills = z.object({ variables: z.array(Fill).max(20), header: Fill.nullable().default(null), buttons: z.array(Fill.nullable()).max(WA_LIMITS.buttons).default([]) });
const bad = (code: string, message: string) => new BadRequestException({ code, message });

/** WhatsApp templates (8.41): written here, checked by Meta, kept in step with Meta. */
export class WhatsAppTemplatesController {
  constructor(private db: DbService, private wa: WhatsAppService) {}

  private async one(tx: Tx, id: string) {
    const t = await tx.messageTemplate.findFirst({ where: { id, channel: 'whatsapp' } });
    if (!t) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' });
    return t;
  }
  private async connection() {
    const cfg = await this.db.tenant((tx) => this.wa.config(tx));
    if (!cfg) throw bad('WHATSAPP_OFF', 'WhatsApp is not connected (Integrations → WhatsApp Cloud API)');
    if (!/^[A-Za-z0-9_]{3,40}$/.test(cfg.values.wabaId ?? '')) throw bad('WABA_REQUIRED', 'Add the WhatsApp business account ID in Integrations → WhatsApp Cloud API');
    return cfg;
  }
  private shape(t: MessageTemplate) {
    const extras = t.extras as unknown as WaExtras;
    return {
      id: t.id, name: t.name, language: t.language, category: t.category, body: t.body, variables: t.variables, extras, status: t.status, statusReason: t.statusReason, quality: t.quality, atMeta: !!t.metaId, isArchived: t.isArchived,
      blanks: waBlanks(t.body), file: t.headerKey ? { name: t.headerName, type: t.headerType } : null, cannotSend: waCannotSend({ ...t, extras }),
    };
  }

  list() {
    return this.db.tenant(async (tx) => ({
      connected: !!(await this.wa.config(tx)),
      templates: (await tx.messageTemplate.findMany({ where: { channel: 'whatsapp', isArchived: false }, orderBy: [{ name: 'asc' }, { language: 'asc' }], take: 1000 })).map((t) => this.shape(t)),
      fields: Object.entries(BULK_FIELDS).map(([key, label]) => ({ key, label })),
    }));
  }

  create(body: unknown) {
    const input = parse(Body, body);
    const problems = waTemplateProblems({ ...input, extras: input.extras });
    if (problems.length) throw bad('TEMPLATE_PROBLEM', problems.join('. '));
    return this.db.tenant(async (tx) => {
      if (await tx.messageTemplate.count({ where: { channel: 'whatsapp', name: input.name, language: input.language } })) throw bad('DUPLICATE_TEMPLATE', 'There is already a template with this name in this language');
      const t = await tx.messageTemplate.create({ data: { tenantId: tenantId(), createdById: auth().userId, ...input, extras: input.extras as Prisma.InputJsonValue, status: 'draft' } });
      await this.db.audit(tx, { entity: 'message_template', entityId: t.id, action: 'message_template.created', newValue: { name: t.name, language: t.language } });
      return this.shape(t);
    });
  }

  /** Changes the words. A template that is at Meta already is checked there first, then saved here, so both always match. */
  async update(id: string, body: unknown) {
    const input = parse(Body.omit({ name: true, language: true }), body);
    const t = await this.db.tenant((tx) => this.one(tx, id));
    const next = { ...t, ...input, extras: input.extras as WaExtras };
    const problems = waTemplateProblems(next);
    if (problems.length) throw bad('TEMPLATE_PROBLEM', problems.join('. '));
    if (t.metaId && !['approved', 'rejected', 'paused'].includes(t.status)) throw bad('NOT_NOW', 'Meta is checking this template now. Wait for the answer');
    const kept = (t.extras as unknown as WaExtras).header?.format === next.extras.header?.format;
    const data: Prisma.MessageTemplateUpdateInput = { ...input, extras: input.extras as Prisma.InputJsonValue, paramNames: [], ...(kept ? {} : { headerKey: null, headerType: null, headerName: null, headerMediaId: null, headerMediaAt: null }) };
    if (t.metaId) {
      if (isMediaHeader(next.extras.header) && !(kept && t.headerKey)) throw bad('FILE_REQUIRED', 'Add the photo, video or document first');
      if (t.category !== input.category && t.status === 'approved') throw bad('CATEGORY_FIXED', 'The category of an approved template cannot be changed. Make a new template');
      await this.toMeta(next);
      Object.assign(data, { status: 'pending', statusReason: null });
    }
    return this.db.tenant(async (tx) => {
      const saved = await tx.messageTemplate.update({ where: { id }, data });
      if (!kept && t.headerKey) await storage.remove(t.headerKey).catch(() => undefined);
      await this.db.audit(tx, { entity: 'message_template', entityId: id, action: 'message_template.changed', newValue: { name: t.name, atMeta: !!t.metaId } });
      return this.shape(saved);
    });
  }

  /** The photo, video or document in the heading: the sample for Meta, and what customers get. */
  async file(id: string, req: Request, q: { name?: unknown }) {
    const name = String(q.name ?? '').replace(/[^\p{L}\p{N}._ -]/gu, '').trim().slice(-100) || 'file';
    const t = await this.db.tenant((tx) => this.one(tx, id));
    const h = (t.extras as unknown as WaExtras).header;
    if (!isMediaHeader(h)) throw bad('NO_FILE_HERE', 'This template has no photo, video or document');
    const rule = WA_HEADER_FILES[h.format];
    const data = await readBody(req, rule.maxMb * 1024 * 1024);
    const f = waFile(name);
    if (!f || !rule.types.includes(f.type) || !fitsType(data, f.type)) throw bad('WRONG_FILE', h.format === 'IMAGE' ? 'Choose a JPG or PNG photo' : h.format === 'VIDEO' ? 'Choose an MP4 video' : 'Choose a PDF');
    const key = `whatsapp/${t.tenantId}/template-${t.id}-${randomUUID()}`;
    await storage.put(key, data);
    const saved = await this.db.tenant((tx) => tx.messageTemplate.update({ where: { id }, data: { headerKey: key, headerType: f.type, headerName: name, headerMediaId: null, headerMediaAt: null } }));
    if (t.headerKey) await storage.remove(t.headerKey).catch(() => undefined);
    return this.shape(saved);
  }

  private async toMeta(t: MessageTemplate | (Omit<MessageTemplate, 'extras'> & { extras: WaExtras })) {
    const cfg = await this.connection();
    const x = { ...t, extras: t.extras as unknown as WaExtras };
    let handle: string | null = null;
    if (isMediaHeader(x.extras.header)) {
      if (!t.headerKey) throw bad('FILE_REQUIRED', 'Add the photo, video or document first');
      handle = await graphSample(cfg, await storage.get(t.headerKey), t.headerType!, t.headerName ?? 'file');
    }
    const components = waComponents(x, handle);
    if (t.metaId) { await graphCall(cfg, 'POST', encodeURIComponent(t.metaId), { category: t.category.toUpperCase(), components }); return { id: t.metaId, status: 'PENDING', category: undefined }; }
    return graphCall<{ id?: string; status?: string; category?: string }>(cfg, 'POST', `${encodeURIComponent(cfg.values.wabaId!)}/message_templates`, { name: t.name, language: t.language, category: t.category.toUpperCase(), components });
  }

  async submit(id: string) {
    rateLimit(`wa-template:${tenantId()}`, 20);
    const t = await this.db.tenant((tx) => this.one(tx, id));
    if (t.metaId && !['rejected', 'draft'].includes(t.status)) throw bad('SENT_ALREADY', 'Meta has this template already');
    const problems = waTemplateProblems({ ...t, extras: t.extras as unknown as WaExtras });
    if (problems.length) throw bad('TEMPLATE_PROBLEM', problems.join('. '));
    const r = await this.toMeta(t);
    const category = String(r.category ?? '').toLowerCase();
    return this.db.tenant(async (tx) => {
      const saved = await tx.messageTemplate.update({ where: { id }, data: { metaId: r.id ? String(r.id) : null, status: waStatus(r.status) ?? 'pending', statusReason: null, ...(['marketing', 'utility'].includes(category) ? { category } : {}) } });
      await this.db.audit(tx, { entity: 'message_template', entityId: id, action: 'message_template.submitted', newValue: { name: t.name, language: t.language } });
      return this.shape(saved);
    });
  }

  /** What fills the blanks: only for us, Meta is not asked. */
  fills(id: string, body: unknown) {
    const input = parse(Fills, body);
    return this.db.tenant(async (tx) => {
      const t = await this.one(tx, id);
      if (input.variables.length !== waBlanks(t.body)) throw bad('VARIABLES_MISMATCH', `The message has ${waBlanks(t.body)} blank(s). Say what fills each one`);
      const extras = structuredClone(t.extras) as unknown as WaExtras;
      if (extras.header?.format === 'TEXT' && input.header) extras.header.fill = input.header;
      extras.buttons?.forEach((b, i) => { if (input.buttons[i] && (b.type === 'COPY_CODE' || /\{\{1\}\}$/.test(b.url ?? ''))) b.fill = input.buttons[i]!; });
      return this.shape(await tx.messageTemplate.update({ where: { id }, data: { variables: input.variables, extras: extras as Prisma.InputJsonValue } }));
    });
  }

  /** Reads every template from Meta: new ones appear here, known ones get their state and words. What fills the blanks stays. */
  async sync() {
    rateLimit(`wa-sync:${tenantId()}`, 6);
    const cfg = await this.connection();
    const all: MetaTemplate[] = [];
    let after = '';
    for (let page = 0; page < 20; page++) {
      const r = await graphCall<{ data?: MetaTemplate[]; paging?: { cursors?: { after?: string }; next?: string } }>(cfg, 'GET', `${encodeURIComponent(cfg.values.wabaId!)}/message_templates?fields=id,name,language,status,category,components,rejected_reason,quality_score,parameter_format&limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`);
      all.push(...(r.data ?? []));
      after = r.paging?.cursors?.after ?? '';
      if (!r.paging?.next || !after) break;
    }
    return this.db.tenant(async (tx) => {
      const have = await tx.messageTemplate.findMany({ where: { channel: 'whatsapp' } });
      const seen = new Set<string>();
      let added = 0, changed = 0;
      for (const m of all.map(readMetaTemplate)) {
        if (!m.name || !m.body || m.name.length > 512) continue;
        const old = have.find((t) => t.name === m.name && t.language === m.language);
        if (old) seen.add(old.id);
        const before = old ? (old.extras as unknown as WaExtras) : {};
        const extras: WaExtras = { ...m.extras, ...(m.extras.header ? { header: { ...m.extras.header, ...(before.header?.fill ? { fill: before.header.fill } : {}) } } : {}), ...(m.extras.buttons ? { buttons: m.extras.buttons.map((b, i) => ({ ...b, ...(before.buttons?.[i]?.type === b.type && before.buttons[i].fill ? { fill: before.buttons[i].fill } : {}) })) } : {}) };
        const data = { metaId: m.metaId, status: m.status, statusReason: m.reason, quality: m.quality, category: m.category, body: m.body, paramNames: m.paramNames, extras: extras as Prisma.InputJsonValue };
        if (!old) { await tx.messageTemplate.create({ data: { tenantId: tenantId(), createdById: auth().userId, channel: 'whatsapp', name: m.name, language: m.language, variables: [], ...data } }); added++; continue; }
        await tx.messageTemplate.update({ where: { id: old.id }, data: { ...data, ...(old.variables.length === m.blanks ? {} : { variables: [] }) } });
        changed++;
      }
      // Gone at Meta. Templates that were only typed in here by hand are left alone.
      const lost = have.filter((t) => t.metaId && !seen.has(t.id) && t.status !== 'draft').map((t) => t.id);
      if (lost.length) await tx.messageTemplate.updateMany({ where: { id: { in: lost } }, data: { status: 'disabled', statusReason: 'It was deleted in WhatsApp Manager' } });
      await this.db.audit(tx, { entity: 'message_template', entityId: tenantId(), action: 'message_template.synced', newValue: { added, changed, gone: lost.length } });
      return { added, changed, gone: lost.length };
    }, { timeoutMs: 60_000 });
  }

  /** Deletes it at Meta (this language only) and puts it away here. */
  async remove(id: string) {
    const t = await this.db.tenant((tx) => this.one(tx, id));
    if (t.metaId) { const cfg = await this.connection(); await graphCall(cfg, 'DELETE', `${encodeURIComponent(cfg.values.wabaId!)}/message_templates?hsm_id=${encodeURIComponent(t.metaId)}&name=${encodeURIComponent(t.name)}`); }
    await this.db.tenant(async (tx) => {
      const used = await tx.broadcast.count({ where: { templateId: id } }) + await tx.bulkMessage.count({ where: { templateId: id } });
      if (!used && t.status === 'draft') await tx.messageTemplate.delete({ where: { id } });
      else await tx.messageTemplate.update({ where: { id }, data: { isArchived: true, ...(t.metaId ? { status: 'disabled', metaId: null } : {}) } });
      await this.db.audit(tx, { entity: 'message_template', entityId: id, action: 'message_template.deleted', newValue: { name: t.name, language: t.language } });
    });
    return { ok: true };
  }
}

/** Routes of WhatsAppTemplatesController (Express). */
export const WhatsAppTemplatesRoutes = controller({ prefix: 'api/v1/whatsapp/templates', feature: 'svc.whatsapp_crm', perm: 'crm.whatsapp.broadcast', create: (get) => new WhatsAppTemplatesController(get(DbService), get(WhatsAppService)) }, (r, c) => {
  r.get('', {}, () => c.list());
  r.post('', {}, (req) => c.create(req.body));
  r.post('sync', {}, () => c.sync());
  r.patch(':id', {}, (req) => c.update(param(req, 'id'), req.body));
  r.post(':id/file', {}, (req) => c.file(param(req, 'id'), req, query(req)));
  r.post(':id/submit', {}, (req) => c.submit(param(req, 'id')));
  r.patch(':id/fills', {}, (req) => c.fills(param(req, 'id'), req.body));
  r.delete(':id', {}, (req) => c.remove(param(req, 'id')));
});
