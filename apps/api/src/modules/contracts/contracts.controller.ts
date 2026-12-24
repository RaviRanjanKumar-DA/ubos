import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { formatMoney, CONTRACT_FIELDS, CONTRACT_KINDS, fillContract, SIGNER_ROLES, STARTER_CONTRACTS, unfilledFields, type ContractKind, type SignerRole } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { activity } from '../../common/lead-ops';
import { Mailer } from '../../auth/mailer';
import { randomToken, sha256 } from '../../auth/crypto';
import { storage } from '../../common/storage';
import { webBase } from '../connected/providers';
import { controller, param, query } from '../../http/router';

const KINDS = Object.keys(CONTRACT_KINDS) as [ContractKind, ...ContractKind[]];
const ROLES = Object.keys(SIGNER_ROLES) as [SignerRole, ...SignerRole[]];
const TemplateBody = z.object({
  name: z.string().trim().min(2).max(100), kind: z.enum(KINDS).default('agreement'), body: z.string().trim().min(10).max(60_000),
  workspaceId: z.string().uuid().nullable().optional(),
});
const Signer = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(160), role: z.enum(ROLES).default('customer') });
const Create = z.object({ leadId: z.string().uuid(), templateId: z.string().uuid().optional(), starter: z.string().max(20).optional(), quoteId: z.string().uuid().optional(), title: z.string().trim().min(2).max(140).optional() });
const Update = z.object({
  title: z.string().trim().min(2).max(140).optional(), body: z.string().trim().min(10).max(60_000).optional(),
  signers: z.array(Signer).min(1).max(10).optional(), sequential: z.boolean().optional(), expiresInDays: z.number().int().min(1).max(180).nullable().optional(),
});
const Void = z.object({ reason: z.string().trim().min(3).max(300) });

const istDay = (d = new Date()) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });
const rupees = (p: number) => (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const signLink = (org: string, token: string) => `${webBase()}/sign/${org}/${token}`;

/** Contract templates and contracts made from leads, sent for e-signature (OTP + drawn or typed signature). */
export class ContractsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  // ── Templates ──

  templates() {
    return this.db.tenant(async (tx) => {
      const ws = auth().workspaceId;
      const rows = await tx.contractTemplate.findMany({ where: { isArchived: false, OR: [{ workspaceId: null }, ws ? { workspaceId: ws } : { workspaceId: { in: auth().accessibleWorkspaceIds } }] }, orderBy: { name: 'asc' } });
      return {
        templates: rows, starters: STARTER_CONTRACTS.map(({ key, name, kind }) => ({ key, name, kind })),
        fields: Object.entries(CONTRACT_FIELDS).map(([value, label]) => ({ value, label })), kinds: Object.entries(CONTRACT_KINDS).map(([value, label]) => ({ value, label })),
        canManage: !!auth().permissions['crm.contract.manage'],
      };
    });
  }

  createTemplate(body: unknown) {
    const input = parse(TemplateBody, body);
    const ws = input.workspaceId === undefined ? auth().workspaceId ?? null : input.workspaceId;
    this.assertWs(ws);
    return this.db.tenant(async (tx) => {
      const t = await tx.contractTemplate.create({ data: { tenantId: tenantId(), workspaceId: ws, name: input.name, kind: input.kind, body: input.body, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'contract_template', entityId: t.id, action: 'contract_template.created', newValue: { name: t.name } });
      return t;
    });
  }

  updateTemplate(id: string, body: unknown) {
    const input = parsePatch(TemplateBody.partial().extend({ isArchived: z.boolean().optional() }), body);
    return this.db.tenant(async (tx) => {
      const t = await tx.contractTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' });
      this.assertWs(t.workspaceId);
      const next = await tx.contractTemplate.update({ where: { id }, data: { name: input.name, kind: input.kind, body: input.body, isArchived: input.isArchived } });
      await this.db.audit(tx, { workspaceId: t.workspaceId, entity: 'contract_template', entityId: id, action: input.isArchived ? 'contract_template.archived' : 'contract_template.updated', newValue: { name: next.name } });
      return next;
    });
  }

  // ── Contracts ──

  list(leadId?: string, status?: string) {
    return this.db.tenant(async (tx) => {
      const rows = await tx.contract.findMany({
        where: { ...(status ? { status } : {}), leadId: { in: (await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), leadId ? { id: leadId } : {}] }, select: { id: true }, take: 5000 })).map((l) => l.id) } },
        include: { signers: { orderBy: { position: 'asc' }, select: { name: true, status: true, signedAt: true } } }, orderBy: { createdAt: 'desc' }, take: 300,
      });
      const names = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      return rows.map((r) => ({ id: r.id, number: r.number, title: r.title, kind: r.kind, status: r.status, leadId: r.leadId, customer: names.get(r.customerId) ?? '', sentAt: r.sentAt, completedAt: r.completedAt, createdAt: r.createdAt, signers: r.signers }));
    });
  }

  /** Makes a draft from a template (or a starter) with the lead's, customer's and quote's details filled in. */
  create(body: unknown) {
    const input = parse(Create, body);
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.contract.manage'), { id: input.leadId }] }, include: { customer: true, workspace: { select: { name: true } } } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const tpl = input.templateId ? await tx.contractTemplate.findFirst({ where: { id: input.templateId, isArchived: false } }) : null;
      const starter = !tpl && input.starter ? STARTER_CONTRACTS.find((s) => s.key === input.starter) : null;
      if (!tpl && !starter) throw new BadRequestException({ code: 'TEMPLATE_REQUIRED', message: 'Choose a template' });
      const quote = input.quoteId ? await tx.quote.findFirst({ where: { id: input.quoteId, leadId: lead.id }, include: { items: { orderBy: { position: 'asc' } } } }) : null;
      if (input.quoteId && !quote) throw new BadRequestException({ code: 'QUOTE_NOT_FOUND', message: 'That quote is not on this lead' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('contract-number:' || current_setting('app.tenant_id')))`;
      const year = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 4);
      const count = await tx.contract.count({ where: { number: { startsWith: `C-${year}-` } } });
      const number = `C-${year}-${String(count + 1).padStart(4, '0')}`;
      const profile = await tx.billingProfile.findUnique({ where: { workspaceId: lead.workspaceId } });
      const owner = lead.ownerId ? await tx.user.findUnique({ where: { id: lead.ownerId }, select: { name: true } }) : null;
      const cf = (lead.customFields ?? {}) as Record<string, unknown>;
      const foreign = !!quote && quote.currency !== 'INR'; // 6.5: other currencies carry their own symbol
      const values: Record<string, string | null> = {
        'customer.name': lead.customer.name, 'customer.code': lead.customer.code, 'customer.email': lead.customer.email, 'customer.mobile': lead.customer.mobile,
        'customer.city': lead.customer.city, 'customer.address': lead.customer.billingAddress ?? lead.customer.city, 'customer.gstin': lead.customer.gstin,
        'lead.owner': owner?.name ?? null, 'lead.source': lead.source, 'lead.business_line': lead.workspace.name,
        'org.name': ctx().tenant!.name, 'org.legal_name': profile?.legalName ?? ctx().tenant!.name, 'org.gstin': profile?.gstin ?? null, 'org.address': profile?.address ?? null,
        'quote.number': quote?.number ?? null, 'quote.total': quote ? (foreign ? formatMoney(quote.totalPaise, quote.currency) : rupees(quote.totalPaise)) : null, 'quote.valid_until': quote?.validUntil ? istDay(quote.validUntil) : null,
        'quote.items': quote ? quote.items.map((i) => `- ${i.name} × ${i.qty} — ${foreign ? formatMoney(i.pricePaise * i.qty, quote.currency) : `₹${rupees(i.pricePaise * i.qty)}`}`).join('\n') : null,
        'contract.number': number, today: istDay(),
        ...Object.fromEntries(Object.entries(cf).map(([k, v]) => [`lead.${k.toLowerCase()}`, Array.isArray(v) ? v.join(', ') : v === null || v === undefined ? null : String(v)])),
      };
      const body = tpl?.body ?? starter!.body;
      const filled = fillContract(foreign ? body.replace(/₹\s*\{\{\s*quote\.total\s*\}\}/g, '{{quote.total}}') : body, values);
      const c = await tx.contract.create({
        data: {
          tenantId: tenantId(), workspaceId: lead.workspaceId, number, title: input.title ?? `${tpl?.name ?? starter!.name} — ${lead.customer.name}`, kind: tpl?.kind ?? starter!.kind,
          templateId: tpl?.id ?? null, leadId: lead.id, customerId: lead.customerId, quoteId: quote?.id ?? null, body: filled.text, createdById: auth().userId,
          signers: lead.customer.email ? { create: [{ tenantId: tenantId(), position: 1, role: 'customer', name: lead.customer.name, email: lead.customer.email.toLowerCase() }] } : undefined,
        },
      });
      await this.event(tx, c.id, null, 'created', { template: tpl?.name ?? starter!.name });
      await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'contract', entityId: c.id, action: 'contract.created', newValue: { number, leadId: lead.id } });
      return { id: c.id, number, missing: filled.missing };
    });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id, 'crm.lead.view');
      const [signers, events, customer] = await Promise.all([
        tx.contractSigner.findMany({ where: { contractId: id }, orderBy: { position: 'asc' } }),
        tx.contractEvent.findMany({ where: { contractId: id }, orderBy: { at: 'asc' } }),
        tx.customer.findUniqueOrThrow({ where: { id: c.customerId }, select: { name: true, code: true } }),
      ]);
      const canManage = !!(await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.contract.manage'), { id: c.leadId }] }, select: { id: true } }));
      const sigs = await Promise.all(signers.map(async (s) => ({
        id: s.id, position: s.position, role: s.role, name: s.name, email: s.email, status: s.status, signedAt: s.signedAt, signedIp: s.signedIp, viewedAt: s.viewedAt,
        signatureType: s.signatureType, typedName: s.typedName, declinedReason: s.declinedReason,
        signatureImage: s.signatureKey ? (await storage.get(s.signatureKey)).toString() : null,
      })));
      return {
        ...c, customer, signers: sigs, canManage, unfilled: unfilledFields(c.body), hasGaps: c.body.includes('________'),
        events: events.map((e) => ({ ...e, signer: e.signerId ? signers.find((s) => s.id === e.signerId)?.name ?? null : null })),
        organization: ctx().tenant!.name,
      };
    });
  }

  update(id: string, body: unknown) {
    const input = parse(Update, body);
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id, 'crm.contract.manage');
      if (c.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'A sent contract cannot be changed. Void it and make a new one.' });
      if (input.signers) {
        const emails = input.signers.map((s) => s.email.toLowerCase());
        if (new Set(emails).size !== emails.length) throw new BadRequestException({ code: 'DUPLICATE_SIGNER', message: 'Each signer needs their own email' });
        await tx.contractSigner.deleteMany({ where: { contractId: id } });
        await tx.contractSigner.createMany({ data: input.signers.map((s, i) => ({ tenantId: tenantId(), contractId: id, position: i + 1, role: s.role, name: s.name, email: s.email.toLowerCase() })) });
      }
      const data: Prisma.ContractUpdateInput = {
        ...(input.title ? { title: input.title } : {}), ...(input.body ? { body: input.body } : {}), ...(input.sequential !== undefined ? { sequential: input.sequential } : {}),
        ...(input.expiresInDays !== undefined ? { expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null } : {}),
      };
      await tx.contract.update({ where: { id }, data });
      return { ok: true };
    });
  }

  /** Freezes the text (with its SHA-256), and emails a signing link to whoever signs first (or everyone). */
  async send(id: string) {
    const r = await this.db.tenant(async (tx) => {
      const c = await this.find(tx, id, 'crm.contract.manage');
      if (c.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'Already sent' });
      if (c.body.includes('________') || unfilledFields(c.body).length) throw new BadRequestException({ code: 'GAPS_IN_TEXT', message: 'Fill the blanks (________) in the text before sending' });
      const signers = await tx.contractSigner.findMany({ where: { contractId: id }, orderBy: { position: 'asc' } });
      if (!signers.length) throw new BadRequestException({ code: 'NO_SIGNERS', message: 'Add at least one signer' });
      const due = c.sequential ? signers.slice(0, 1) : signers;
      const links: { name: string; email: string; link: string }[] = [];
      for (const s of due) {
        const token = randomToken(24);
        await tx.contractSigner.update({ where: { id: s.id }, data: { tokenHash: sha256(token), status: 'sent' } });
        links.push({ name: s.name, email: s.email, link: signLink(ctx().tenant!.slug, token) });
      }
      for (const s of signers.filter((x) => !due.includes(x))) await tx.contractSigner.update({ where: { id: s.id }, data: { tokenHash: null } });
      await tx.contract.update({ where: { id }, data: { status: 'sent', sentAt: new Date(), bodyHash: sha256(c.body), expiresAt: c.expiresAt ?? new Date(Date.now() + 30 * 86_400_000) } });
      await this.event(tx, id, null, 'sent', { to: due.map((s) => s.email) });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: c.leadId } });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'contract', remark: `Contract ${c.number} sent for signing`, data: { contractId: id } }) });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'contract', entityId: id, action: 'contract.sent', newValue: { signers: due.length } });
      return { c, links };
    });
    for (const l of r.links) await this.mailInvite(l, r.c.title, r.c.number);
    return { status: 'sent', sentTo: r.links.map((l) => l.email) };
  }

  /** Sends the signing email again to whoever is due (a fresh link; the old one stops working). */
  async remind(id: string) {
    const r = await this.db.tenant(async (tx) => {
      const c = await this.find(tx, id, 'crm.contract.manage');
      if (c.status !== 'sent') throw new BadRequestException({ code: 'NOT_OUT', message: 'Only a contract out for signing can be reminded' });
      const due = (await tx.contractSigner.findMany({ where: { contractId: id, tokenHash: { not: null }, status: { in: ['sent', 'viewed'] } } }));
      const links = [];
      for (const s of due) {
        const token = randomToken(24);
        await tx.contractSigner.update({ where: { id: s.id }, data: { tokenHash: sha256(token) } });
        links.push({ name: s.name, email: s.email, link: signLink(ctx().tenant!.slug, token) });
      }
      await this.event(tx, id, null, 'reminded', { to: due.map((s) => s.email) });
      return { c, links };
    });
    for (const l of r.links) await this.mailInvite(l, r.c.title, r.c.number);
    return { sentTo: r.links.map((l) => l.email) };
  }

  void(id: string, body: unknown) {
    const { reason } = parse(Void, body);
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id, 'crm.contract.manage');
      if (c.status === 'signed' || c.status === 'voided') throw new BadRequestException({ code: 'CANNOT_VOID', message: c.status === 'signed' ? 'A signed contract cannot be voided' : 'Already voided' });
      await tx.contract.update({ where: { id }, data: { status: 'voided', voidReason: reason } });
      await tx.contractSigner.updateMany({ where: { contractId: id }, data: { tokenHash: null } });
      await this.event(tx, id, null, 'voided', { reason });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'contract', entityId: id, action: 'contract.voided', newValue: { reason } });
      return { ok: true };
    });
  }

  // ── helpers ──

  private async find(tx: Tx, id: string, perm: 'crm.lead.view' | 'crm.contract.manage') {
    const c = await tx.contract.findUnique({ where: { id } });
    if (!c || !(await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, perm), { id: c.leadId }] }, select: { id: true } }))) {
      throw new NotFoundException({ code: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
    }
    return c;
  }

  private assertWs(ws: string | null) {
    if (ws ? !auth().accessibleWorkspaceIds.includes(ws) : auth().permissions['crm.contract.manage'] !== 'ORGANIZATION') {
      throw new ForbiddenException({ code: ws ? 'WORKSPACE_FORBIDDEN' : 'ORG_TEMPLATE_FORBIDDEN', message: ws ? 'No access to this business line' : 'Only organization admins can make templates for every business line' });
    }
  }

  private event(tx: Tx, contractId: string, signerId: string | null, kind: string, data?: Record<string, unknown>) {
    return tx.contractEvent.create({ data: { tenantId: tenantId(), contractId, signerId, kind, ip: ctx().ip ?? null, data: (data ?? {}) as Prisma.InputJsonValue } });
  }

  private mailInvite(l: { name: string; email: string; link: string }, title: string, number: string) {
    const org = ctx().tenant!.name;
    return this.mailer.send(l.email, `Please sign: ${title}`, `Hello ${l.name},\n\n${org} has sent you "${title}" (${number}) to sign.\n\nOpen to read and sign:\n${l.link}\n\nYou will get a one-time code by email to confirm it is you.\n\n${org}`).catch(() => undefined);
  }
}

/** Routes of ContractsController (Express). */
export const ContractsRoutes = controller({ prefix: 'api/v1', feature: 'module.crm', create: (get) => new ContractsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('contract-templates', { perm: 'crm.lead.view' }, () => c.templates());
  r.post('contract-templates', { perm: 'crm.contract.manage' }, (req) => c.createTemplate(req.body));
  r.patch('contract-templates/:id', { perm: 'crm.contract.manage' }, (req) => c.updateTemplate(param(req, 'id'), req.body));
  r.get('contracts', { perm: 'crm.lead.view' }, (req) => c.list(query(req, 'leadId'), query(req, 'status')));
  r.post('contracts', { perm: 'crm.contract.manage' }, (req) => c.create(req.body));
  r.get('contracts/:id', { perm: 'crm.lead.view' }, (req) => c.one(param(req, 'id')));
  r.patch('contracts/:id', { perm: 'crm.contract.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.post('contracts/:id/send', { status: 200 }, (req) => c.send(param(req, 'id')));
  r.post('contracts/:id/remind', { status: 200 }, (req) => c.remind(param(req, 'id')));
  r.post('contracts/:id/void', { status: 200 }, (req) => c.void(param(req, 'id'), req.body));
});
