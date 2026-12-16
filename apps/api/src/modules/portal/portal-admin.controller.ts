import { BadRequestException, NotFoundException } from '../../http/exceptions';
import type { Request } from 'express';
import { z } from 'zod';
import { normalizeMobile, PORTAL, portalColor, portalDocType, safeDocName } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { storage } from '../../common/storage';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { webBase } from '../connected/providers';
import { controller, param, query } from '../../http/router';

const Settings = z.object({
  isEnabled: z.boolean(),
  title: z.string().trim().min(2).max(80),
  welcome: z.string().trim().max(500).nullable().optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour like #5b3fd6'),
  supportEmail: z.string().trim().email().max(160).nullable().optional().or(z.literal('')),
  supportPhone: z.string().trim().max(20).nullable().optional().or(z.literal('')),
  showInvoices: z.boolean(), showTickets: z.boolean(), showAccess: z.boolean(), showDocuments: z.boolean(),
  smsTemplateId: z.string().uuid().nullable().optional(),
  ticketWorkspaceId: z.string().uuid().nullable().optional(),
});

/** Reads a raw upload (the body is the file itself), refusing anything over `max` bytes with a clear answer. */
function readBody(req: Request, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= max) parts.push(c); });
    req.on('end', () => (size > max ? reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: `Choose a file under ${Math.round(max / 1024 / 1024)} MB` })) : resolve(Buffer.concat(parts))));
    req.on('error', reject);
  });
}

const portalUrl = () => `${webBase()}/portal/${ctx().tenant!.slug}`;

/** Customer portal settings (admins) and, per customer, shared documents, invites and signing out. */
export class PortalAdminController {
  constructor(private db: DbService, private mailer: Mailer) {}

  get() {
    return this.db.tenant(async (tx) => {
      const [s, smsTemplates, workspaces, sessions] = await Promise.all([
        tx.portalSetting.findFirst(),
        tx.messageTemplate.findMany({ where: { channel: 'sms', isArchived: false }, select: { id: true, name: true, body: true }, orderBy: { name: 'asc' } }),
        tx.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        tx.portalSession.count({ where: { revokedAt: null, expiresAt: { gt: new Date() } } }),
      ]);
      return {
        settings: s ?? { isEnabled: false, title: `${ctx().tenant!.name} — customer portal`, welcome: null, brandColor: '#5b3fd6', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: null, logoKey: null },
        url: portalUrl(), activeSessions: sessions,
        smsTemplates: smsTemplates.filter((t) => (t.body.match(/\{#var#\}/gi) ?? []).length === 1).map((t) => ({ value: t.id, label: t.name })),
        workspaces: workspaces.map((w) => ({ value: w.id, label: w.name })),
      };
    });
  }

  save(body: unknown) {
    const input = parse(Settings, body);
    if (input.supportPhone && !normalizeMobile(input.supportPhone)) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid support phone number' });
    return this.db.tenant(async (tx) => {
      if (input.smsTemplateId) {
        const t = await tx.messageTemplate.findFirst({ where: { id: input.smsTemplateId, channel: 'sms', isArchived: false } });
        if (!t || (t.body.match(/\{#var#\}/gi) ?? []).length !== 1) throw new BadRequestException({ code: 'INVALID_TEMPLATE', message: 'Choose an SMS template with exactly one {#var#} for the code' });
      }
      if (input.ticketWorkspaceId && !(await tx.workspace.findFirst({ where: { id: input.ticketWorkspaceId, isArchived: false } }))) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Unknown business line' });
      const data = { ...input, brandColor: portalColor(input.brandColor), supportEmail: input.supportEmail || null, supportPhone: input.supportPhone ? normalizeMobile(input.supportPhone) : null, welcome: input.welcome || null, updatedById: auth().userId };
      const s = await tx.portalSetting.upsert({ where: { tenantId: tenantId() }, update: data, create: { ...data, tenantId: tenantId() } });
      await this.db.audit(tx, { entity: 'portal', entityId: s.id, action: 'portal.settings_saved', newValue: { isEnabled: s.isEnabled, title: s.title, show: [s.showInvoices, s.showTickets, s.showAccess, s.showDocuments], sms: !!s.smsTemplateId } });
      return { settings: s, url: portalUrl() };
    });
  }

  async logo(req: Request) {
    const data = await readBody(req, 1024 * 1024);
    const type = portalDocType(data);
    if (!type || type === 'application/pdf') throw new BadRequestException({ code: 'NOT_A_PICTURE', message: 'Choose a JPG, PNG or WebP picture under 1 MB' });
    const exists = await this.db.tenant((tx) => tx.portalSetting.findFirst({ select: { id: true } }));
    if (!exists) throw new BadRequestException({ code: 'SAVE_SETTINGS_FIRST', message: 'Save the portal settings first' });
    const key = `${tenantId()}/portal/logo-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    return this.db.tenant(async (tx) => {
      const s = await tx.portalSetting.update({ where: { tenantId: tenantId() }, data: { logoKey: key, logoType: type } });
      await this.db.audit(tx, { entity: 'portal', entityId: s.id, action: 'portal.logo_changed', newValue: { type, bytes: data.length } });
      return { ok: true };
    });
  }

  removeLogo() {
    return this.db.tenant(async (tx) => {
      const s = await tx.portalSetting.update({ where: { tenantId: tenantId() }, data: { logoKey: null, logoType: null } });
      await this.db.audit(tx, { entity: 'portal', entityId: s.id, action: 'portal.logo_changed', newValue: { removed: true } });
      return { ok: true };
    });
  }

  // ── Per customer (Customer 360) ──

  /** Portal status of one customer: shared documents, signed-in devices, last visit. */
  customer(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.visible(tx, id, 'crm.customer.view');
      const [s, docs, sessions] = await Promise.all([
        tx.portalSetting.findFirst({ select: { isEnabled: true, showDocuments: true } }),
        tx.portalDocument.findMany({ where: { customerId: c.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
        tx.portalSession.findMany({ where: { customerId: c.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: 'desc' } }),
      ]);
      const names = new Map((await tx.user.findMany({ where: { id: { in: docs.map((d) => d.uploadedById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return {
        enabled: !!s?.isEnabled, url: portalUrl(), canInvite: !!c.email, lastSeenAt: sessions[0]?.lastSeenAt ?? null, devices: sessions.length,
        documents: docs.map((d) => ({ id: d.id, name: d.name, contentType: d.contentType, size: d.size, viewedAt: d.viewedAt, isArchived: d.isArchived, createdAt: d.createdAt, uploadedBy: names.get(d.uploadedById) ?? '' })),
      };
    });
  }

  /** Shares a PDF or picture with the customer (the body is the file; ?name= gives its name). */
  async upload(id: string, name: string | undefined, req: Request) {
    const c = await this.db.tenant((tx) => this.visible(tx, id, 'crm.customer.update')); // nothing reaches the disk for someone else's customer
    const data = await readBody(req, PORTAL.docMaxBytes);
    const type = portalDocType(data);
    if (!type) throw new BadRequestException({ code: 'NOT_ALLOWED_FILE', message: 'Share a PDF, JPG, PNG or WebP file' });
    const key = `${tenantId()}/portal-docs/${c.id}/${randomToken(9).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    return this.db.tenant(async (tx) => {
      const d = await tx.portalDocument.create({ data: { tenantId: tenantId(), customerId: c.id, workspaceId: auth().workspaceId ?? null, name: safeDocName(name ?? 'document'), fileKey: key, contentType: type, size: data.length, uploadedById: auth().userId } });
      await this.db.audit(tx, { entity: 'customer', entityId: c.id, action: 'portal.document_shared', newValue: { documentId: d.id, name: d.name, bytes: d.size } });
      return { id: d.id, name: d.name };
    });
  }

  /** Stops showing a document in the portal. The file is kept (archive, never delete). */
  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const d = await tx.portalDocument.findUnique({ where: { id } });
      if (!d) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found' });
      await this.visible(tx, d.customerId, 'crm.customer.update');
      await tx.portalDocument.update({ where: { id }, data: { isArchived: true } });
      await this.db.audit(tx, { entity: 'customer', entityId: d.customerId, action: 'portal.document_archived', newValue: { documentId: id, name: d.name } });
      return { ok: true };
    });
  }

  /** Emails the customer the portal link (they sign in with a code sent to the same email). */
  async invite(id: string) {
    const prep = await this.db.tenant(async (tx) => {
      const c = await this.visible(tx, id, 'crm.customer.update');
      const s = await tx.portalSetting.findFirst();
      if (!s?.isEnabled) throw new BadRequestException({ code: 'PORTAL_OFF', message: 'Switch the customer portal on first (Settings → Customer portal)' });
      if (!c.email) throw new BadRequestException({ code: 'NO_EMAIL', message: 'Add the customer’s email first' });
      return { c, s };
    });
    await this.mailer.send(prep.c.email!, `Your ${prep.s.title}`, `Hello ${prep.c.name},\n\nSee your invoices, receipts, support tickets${prep.s.showAccess ? ', course and software access' : ''} and documents in one place:\n${portalUrl()}\n\nSign in with this email address — we send you a one-time code, no password needed.\n\n${ctx().tenant!.name}`)
      .catch(() => { throw new BadRequestException({ code: 'EMAIL_FAILED', message: 'The invite email could not be sent' }); });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'customer', entityId: prep.c.id, action: 'portal.invited', newValue: {} }));
    return { ok: true, sentTo: prep.c.email };
  }

  /** Signs the customer out of the portal on every device. */
  signOut(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.visible(tx, id, 'crm.customer.update');
      const r = await tx.portalSession.updateMany({ where: { customerId: c.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.db.audit(tx, { entity: 'customer', entityId: c.id, action: 'portal.signed_out', newValue: { devices: r.count } });
      return { devices: r.count };
    });
  }

  /** Customers this person can already see — the same rule as Customer 360. */
  private async visible(tx: Tx, id: string, perm: 'crm.customer.view' | 'crm.customer.update') {
    const c = await tx.customer.findFirst({ where: { id, mergedIntoId: null, leads: { some: await scopeFilter(tx, perm) } } });
    if (!c) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    return c;
  }
}

/** Routes of PortalAdminController (Express). */
export const PortalAdminRoutes = controller({ prefix: 'api/v1', feature: 'module.crm', create: (get) => new PortalAdminController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('portal/settings', { perm: 'portal.manage', minScope: 'ORGANIZATION' }, () => c.get());
  r.put('portal/settings', { perm: 'portal.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.post('portal/logo', { perm: 'portal.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.logo(req));
  r.delete('portal/logo', { perm: 'portal.manage', minScope: 'ORGANIZATION' }, () => c.removeLogo());
  r.get('customers/:id/portal', { perm: 'crm.customer.view' }, (req) => c.customer(param(req, 'id')));
  r.post('customers/:id/portal/documents', { perm: 'crm.customer.update' }, (req) => c.upload(param(req, 'id'), query(req, 'name'), req));
  r.post('portal-documents/:id/archive', { perm: 'crm.customer.update', status: 200 }, (req) => c.archive(param(req, 'id')));
  r.post('customers/:id/portal/invite', { perm: 'crm.customer.update', status: 200 }, (req) => c.invite(param(req, 'id')));
  r.post('customers/:id/portal/sign-out', { perm: 'crm.customer.update', status: 200 }, (req) => c.signOut(param(req, 'id')));
});
