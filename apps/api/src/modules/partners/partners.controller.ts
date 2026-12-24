import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { COMMISSION_STATUSES, commissionMove, nextPartnerCode, normalizeMobile, PARTNER, PARTNER_KINDS } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { activity } from '../../common/lead-ops';
import { Mailer } from '../../auth/mailer';
import { webBase } from '../connected/providers';
import { decrypt } from '../../auth/crypto';
import { ensureRefCode } from './affiliate-core';
import { partnerSignInLink } from './partner-portal.controller';
import { controller, param, query } from '../../http/router';

const PartnerBody = z.object({
  name: z.string().trim().min(2).max(120), kind: z.enum(Object.keys(PARTNER_KINDS) as [keyof typeof PARTNER_KINDS, ...(keyof typeof PARTNER_KINDS)[]]).default('partner'),
  contactName: z.string().trim().max(120).nullable().optional(), email: z.string().trim().toLowerCase().email().nullable().optional().or(z.literal('')),
  mobile: z.string().trim().max(20).nullable().optional(), city: z.string().trim().max(80).nullable().optional(),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid GSTIN').nullable().optional().or(z.literal('')),
  commissionPct: z.number().min(0).max(PARTNER.maxPct).default(0), commissionFlatPaise: z.number().int().min(0).max(100_000_000).default(0),
  workspaceIds: z.array(z.string().uuid()).max(50).default([]), managerId: z.string().uuid().nullable().optional(),
  status: z.enum(['active', 'paused']).default('active'), notes: z.string().trim().max(2000).nullable().optional(),
});
const Decide = z.object({ status: z.enum(['approved', 'paid', 'cancelled', 'pending']), note: z.string().trim().max(500).optional(), paidRef: z.string().trim().max(120).optional() });
const ReportQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });
const Link = z.object({ partnerId: z.string().uuid().nullable() });

/** Where a partner wants to be paid is encrypted and only shown where it is needed. */
const safe = <T extends { payToEnc: string | null }>({ payToEnc: _p, ...p }: T) => p;

/** Partners and dealers (6.3): who they are, their leads and commissions, and the channel sales report. */
export class PartnersController {
  constructor(private db: DbService, private mailer: Mailer) {}

  list() {
    return this.db.tenant(async (tx) => {
      const partners = await tx.partner.findMany({ orderBy: [{ status: 'asc' }, { name: 'asc' }] });
      const ws = this.wsFilter();
      const [leads, comm, users] = await Promise.all([
        tx.lead.groupBy({ by: ['partnerId'], where: { partnerId: { not: null }, deletedAt: null, ...ws }, _count: { _all: true } }),
        tx.partnerCommission.groupBy({ by: ['partnerId', 'status'], where: { ...ws }, _sum: { amountPaise: true }, _count: { _all: true } }),
        tx.user.findMany({ where: { id: { in: partners.map((p) => p.managerId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
      ]);
      const sum = (id: string, st: string) => comm.find((c) => c.partnerId === id && c.status === st)?._sum.amountPaise ?? 0;
      return {
        canManage: auth().permissions['partner.manage'] === 'ORGANIZATION',
        portalUrl: `${webBase()}/partner/${ctx().tenant!.slug}`,
        partners: partners.map((p) => ({
          ...safe(p), managerName: users.find((u) => u.id === p.managerId)?.name ?? null, leads: leads.find((l) => l.partnerId === p.id)?._count._all ?? 0,
          won: comm.filter((c) => c.partnerId === p.id && c.status !== 'cancelled').reduce((n, c) => n + c._count._all, 0),
          pendingPaise: sum(p.id, 'pending'), approvedPaise: sum(p.id, 'approved'), paidPaise: sum(p.id, 'paid'),
        })),
      };
    });
  }

  create(body: unknown) {
    const input = this.clean(parse(PartnerBody, body));
    return this.db.tenant(async (tx) => {
      await this.check(tx, input);
      const code = nextPartnerCode((await tx.partner.findMany({ select: { code: true } })).map((p) => p.code));
      const p = await tx.partner.create({ data: { tenantId: tenantId(), code, ...input, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'partner', entityId: p.id, action: 'partner.created', newValue: { code, ...input } as Prisma.InputJsonValue });
      return { ...safe(p), refCode: await ensureRefCode(tx, p) };
    });
  }

  update(id: string, body: unknown) {
    const input = this.clean(parsePatch(PartnerBody.partial(), body));
    return this.db.tenant(async (tx) => {
      const p = await this.own(tx, id);
      await this.check(tx, { ...p, ...input }, id);
      const updated = await tx.partner.update({ where: { id }, data: input });
      // A paused partner is signed out everywhere.
      if (input.status === 'paused') await tx.partnerSession.updateMany({ where: { partnerId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.db.audit(tx, { entity: 'partner', entityId: id, action: 'partner.updated', oldValue: Object.fromEntries(Object.keys(input).map((k) => [k, (p as Record<string, unknown>)[k] ?? null])) as Prisma.InputJsonValue, newValue: input as Prisma.InputJsonValue });
      return safe(updated);
    });
  }

  /** Emails the partner a sign-in link for the partner portal. */
  async invite(id: string) {
    const t = ctx().tenant!;
    const { p, link } = await this.db.tenant(async (tx) => {
      const p = await this.own(tx, id);
      if (!p.email) throw new BadRequestException({ code: 'NO_EMAIL', message: 'Add the partner’s email first' });
      if (p.status !== 'active') throw new BadRequestException({ code: 'PARTNER_PAUSED', message: 'This partner is paused' });
      const link = await partnerSignInLink(tx, t, p.id, null, 7 * 24 * 60);
      await this.db.audit(tx, { entity: 'partner', entityId: id, action: 'partner.invited', newValue: { email: p.email } });
      return { p, link };
    });
    await this.mailer.send(p.email!, `Your partner portal for ${t.name}`, `Hello ${p.contactName || p.name},\n\n${t.name} has opened a partner portal for you. Register new leads there, follow their progress and see your commissions.\n\nOpen it here (the link works for 7 days):\n${link}\n\nLater, sign in at ${webBase()}/partner/${t.slug} with this email address; we send you a one-time code.\n\n${t.name}`)
      .catch(() => { throw new BadRequestException({ code: 'EMAIL_FAILED', message: 'The invitation email could not be sent' }); });
    return { ok: true };
  }

  commissions(status?: string, partnerId?: string) {
    return this.db.tenant(async (tx) => {
      const rows = await tx.partnerCommission.findMany({
        where: { ...this.wsFilter(), ...(status && status in COMMISSION_STATUSES ? { status } : {}), ...(partnerId ? { partnerId } : {}) }, orderBy: { createdAt: 'desc' }, take: 500,
      });
      return this.withNames(tx, rows);
    });
  }

  /** Approve, mark paid (with a reference), cancel, or send back to pending. */
  decide(id: string, body: unknown) {
    const input = parse(Decide, body);
    return this.db.tenant(async (tx) => {
      const c = await tx.partnerCommission.findUnique({ where: { id } });
      if (!c) throw new NotFoundException({ code: 'COMMISSION_NOT_FOUND', message: 'Commission not found' });
      if (!commissionMove(c.status, input.status)) throw new BadRequestException({ code: 'INVALID_MOVE', message: `A commission that is ${c.status} cannot become ${input.status}` });
      if (input.status === 'paid' && !input.paidRef) throw new BadRequestException({ code: 'PAID_REF_REQUIRED', message: 'Add the payment reference (UTR, cheque no.)' });
      if (input.status === 'pending' || input.status === 'approved') {
        // Only one live commission per lead.
        if (await tx.partnerCommission.findFirst({ where: { leadId: c.leadId, kind: c.kind, sourceId: c.sourceId, id: { not: id }, status: { not: 'cancelled' } } })) throw new BadRequestException({ code: 'ALREADY_EXISTS', message: 'This lead already has another commission' });
      }
      const updated = await tx.partnerCommission.update({ where: { id }, data: {
        status: input.status, note: input.note ?? c.note, decidedById: auth().userId, decidedAt: new Date(),
        ...(input.status === 'paid' ? { paidAt: new Date(), paidRef: input.paidRef } : {}),
      } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'partner_commission', entityId: id, action: `partner_commission.${input.status}`, oldValue: { status: c.status }, newValue: { status: input.status, amountPaise: c.amountPaise, paidRef: input.paidRef ?? null, note: input.note ?? null } });
      return updated;
    });
  }

  /** Channel sales: per partner, leads brought, won, deal value and commission, for a period (by lead date). */
  report(query: unknown) {
    const q = parse(ReportQuery, query);
    return this.db.tenant(async (tx) => {
      const created = q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {};
      const leads = await tx.lead.findMany({ where: { partnerId: { not: null }, deletedAt: null, ...this.wsFilter(), ...created }, select: { id: true, partnerId: true, stageId: true, workspaceId: true } });
      const stages = new Map((await tx.leadStage.findMany({ where: { id: { in: [...new Set(leads.map((l) => l.stageId))] } }, select: { id: true, isWon: true, isLost: true } })).map((s) => [s.id, s]));
      const comm = await tx.partnerCommission.findMany({ where: { leadId: { in: leads.map((l) => l.id) }, status: { not: 'cancelled' } } });
      const partners = await tx.partner.findMany({ select: { id: true, code: true, name: true, kind: true } });
      const rows = partners.map((p) => {
        const mine = leads.filter((l) => l.partnerId === p.id);
        const c = comm.filter((x) => x.partnerId === p.id);
        const won = mine.filter((l) => stages.get(l.stageId)?.isWon).length;
        return {
          ...p, leads: mine.length, open: mine.filter((l) => { const s = stages.get(l.stageId); return !s?.isWon && !s?.isLost; }).length, won, lost: mine.filter((l) => stages.get(l.stageId)?.isLost).length,
          conversionPct: mine.length ? Math.round((won / mine.length) * 1000) / 10 : 0, dealPaise: c.reduce((n, x) => n + x.basePaise, 0), commissionPaise: c.reduce((n, x) => n + x.amountPaise, 0),
          paidPaise: c.filter((x) => x.status === 'paid').reduce((n, x) => n + x.amountPaise, 0),
        };
      }).filter((r) => r.leads > 0).sort((a, b) => b.dealPaise - a.dealPaise || b.leads - a.leads);
      const byKind = Object.keys(PARTNER_KINDS).map((k) => {
        const r = rows.filter((x) => x.kind === k);
        return { kind: k, leads: r.reduce((n, x) => n + x.leads, 0), won: r.reduce((n, x) => n + x.won, 0), dealPaise: r.reduce((n, x) => n + x.dealPaise, 0), commissionPaise: r.reduce((n, x) => n + x.commissionPaise, 0) };
      }).filter((k) => k.leads > 0);
      const total = await tx.lead.count({ where: { deletedAt: null, ...this.wsFilter(), ...created } });
      return { rows, byKind, totals: { leads: leads.length, allLeads: total, sharePct: total ? Math.round((leads.length / total) * 1000) / 10 : 0, won: rows.reduce((n, r) => n + r.won, 0), dealPaise: rows.reduce((n, r) => n + r.dealPaise, 0), commissionPaise: rows.reduce((n, r) => n + r.commissionPaise, 0) } };
    });
  }

  /** The partner of a lead, its commission, and who can be picked (for the lead page). */
  forLead(leadId: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [{ id: leadId }, await scopeFilter(tx, 'crm.lead.view')] }, select: { id: true, partnerId: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const canLink = auth().permissions['partner.manage'] === 'ORGANIZATION';
      const [partner, commission, options] = await Promise.all([
        lead.partnerId ? tx.partner.findUnique({ where: { id: lead.partnerId }, select: { id: true, code: true, name: true, kind: true } }) : null,
        auth().permissions['partner.view'] ? tx.partnerCommission.findFirst({ where: { leadId, status: { not: 'cancelled' } } }) : null,
        canLink ? tx.partner.findMany({ where: { status: 'active' }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' } }) : [],
      ]);
      return { partner, commission, canLink, options };
    });
  }

  /** Links a lead to a partner (or removes the link) — e.g. a partner phoned the lead in. */
  link(leadId: string, body: unknown) {
    const { partnerId } = parse(Link, body);
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [{ id: leadId }, await scopeFilter(tx, 'crm.lead.view')] } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      if (partnerId && !(await tx.partner.findFirst({ where: { id: partnerId } }))) throw new BadRequestException({ code: 'PARTNER_NOT_FOUND', message: 'Pick a partner' });
      if (lead.partnerId === partnerId) return { ok: true };
      if (await tx.partnerCommission.findFirst({ where: { leadId, status: { in: ['approved', 'paid'] } } })) throw new BadRequestException({ code: 'COMMISSION_DECIDED', message: 'This lead’s commission is already approved or paid' });
      await tx.partnerCommission.updateMany({ where: { leadId, status: 'pending' }, data: { status: 'cancelled', note: 'Partner changed on the lead', decidedById: auth().userId, decidedAt: new Date() } });
      await tx.lead.update({ where: { id: leadId }, data: { partnerId } });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'remark', remark: partnerId ? 'Partner linked' : 'Partner removed', data: { from: lead.partnerId, to: partnerId } }) });
      await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'lead', entityId: leadId, action: 'lead.partner_changed', oldValue: { partnerId: lead.partnerId }, newValue: { partnerId } });
      return { ok: true };
    });
  }

  get(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.own(tx, id);
      const leads = await tx.lead.findMany({ where: { AND: [{ partnerId: id }, await scopeFilter(tx, 'crm.lead.view')] }, orderBy: { createdAt: 'desc' }, take: 300, include: { customer: { select: { name: true } }, workspace: { select: { name: true } } } });
      const stages = new Map((await tx.leadStage.findMany({ where: { id: { in: leads.map((l) => l.stageId) } }, select: { id: true, name: true, isWon: true, isLost: true } })).map((s) => [s.id, s]));
      const commissions = await this.withNames(tx, await tx.partnerCommission.findMany({ where: { partnerId: id, ...this.wsFilter() }, orderBy: { createdAt: 'desc' } }));
      const sessions = await tx.partnerSession.findFirst({ where: { partnerId: id }, orderBy: { lastSeenAt: 'desc' }, select: { lastSeenAt: true } });
      return {
        partner: { ...safe(p), refCode: await ensureRefCode(tx, p), payTo: p.payToEnc && auth().permissions['partner.manage'] === 'ORGANIZATION' ? decrypt(p.payToEnc) : null },
        visits: (await tx.affiliateVisit.aggregate({ where: { partnerId: id }, _sum: { visits: true } }))._sum.visits ?? 0, lastSeenAt: sessions?.lastSeenAt ?? null, commissions,
        leads: leads.map((l) => ({ id: l.id, name: l.customer.name, workspace: l.workspace.name, stage: stages.get(l.stageId)?.name ?? '', isWon: !!stages.get(l.stageId)?.isWon, isLost: !!stages.get(l.stageId)?.isLost, createdAt: l.createdAt })),
      };
    });
  }

  // ── helpers ──

  /** Business lines this person's partner view covers. */
  private wsFilter(): { workspaceId?: { in: string[] } | string } {
    const a = auth();
    if (a.permissions['partner.view'] === 'ORGANIZATION' && !a.workspaceId) return {};
    return a.workspaceId ? { workspaceId: a.workspaceId } : { workspaceId: { in: a.accessibleWorkspaceIds } };
  }

  private clean<T extends { email?: string | null; gstin?: string | null; mobile?: string | null }>(i: T): T {
    const out = { ...i };
    if (out.email === '') out.email = null;
    if (out.gstin === '') out.gstin = null;
    if (out.mobile) {
      const m = normalizeMobile(out.mobile);
      if (!m) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
      out.mobile = m;
    }
    return out;
  }

  private async check(tx: Tx, p: { email?: string | null; workspaceIds?: string[]; managerId?: string | null }, id?: string) {
    if (p.email && (await tx.partner.findFirst({ where: { email: p.email, ...(id ? { id: { not: id } } : {}) } }))) throw new BadRequestException({ code: 'EMAIL_TAKEN', message: 'Another partner already uses this email' });
    if (p.workspaceIds?.length && (await tx.workspace.count({ where: { id: { in: p.workspaceIds } } })) !== new Set(p.workspaceIds).size) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Pick business lines of this organization' });
    if (p.managerId && !(await tx.user.findFirst({ where: { id: p.managerId, isActive: true } }))) throw new BadRequestException({ code: 'INVALID_USER', message: 'Pick an active person as channel manager' });
  }

  private async own(tx: Tx, id: string) {
    const p = await tx.partner.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'PARTNER_NOT_FOUND', message: 'Partner not found' });
    return p;
  }

  private async withNames(tx: Tx, rows: Awaited<ReturnType<Tx['partnerCommission']['findMany']>>) {
    const [partners, leads] = await Promise.all([
      tx.partner.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partnerId))] } }, select: { id: true, name: true, code: true } }),
      tx.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId) } }, select: { id: true, customer: { select: { name: true } } } }),
    ]);
    return rows.map((r) => ({ ...r, partnerName: partners.find((p) => p.id === r.partnerId)?.name ?? '?', partnerCode: partners.find((p) => p.id === r.partnerId)?.code ?? '', leadName: leads.find((l) => l.id === r.leadId)?.customer.name ?? '?' }));
  }
}

/** Routes of PartnersController (Express). */
export const PartnersRoutes = controller({ prefix: 'api/v1/partners', feature: 'module.partners', create: (get) => new PartnersController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', { perm: 'partner.view' }, () => c.list());
  r.post('', { perm: 'partner.manage', minScope: 'ORGANIZATION' }, (req) => c.create(req.body));
  r.patch(':id', { perm: 'partner.manage', minScope: 'ORGANIZATION' }, (req) => c.update(param(req, 'id'), req.body));
  r.post(':id/invite', { perm: 'partner.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.invite(param(req, 'id')));
  r.get('commissions', { perm: 'partner.view' }, (req) => c.commissions(query(req, 'status'), query(req, 'partnerId')));
  r.post('commissions/:id/status', { perm: 'partner.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.decide(param(req, 'id'), req.body));
  r.get('report', { perm: 'partner.view' }, (req) => c.report(query(req)));
  r.get('lead/:leadId', { perm: 'crm.lead.view' }, (req) => c.forLead(param(req, 'leadId')));
  r.post('lead/:leadId', { perm: 'partner.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.link(param(req, 'leadId'), req.body));
  r.get(':id', { perm: 'partner.view' }, (req) => c.get(param(req, 'id')));
});
