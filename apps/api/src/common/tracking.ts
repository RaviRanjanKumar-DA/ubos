import { Logger } from '@nestjs/common';
import type { Prisma, Tx } from '@ubos/database';
import { companyFromEmail, parseGstin, validVisitorId } from '@ubos/shared';
import { activity } from './lead-ops';

/**
 * A website visitor filled a form or started a chat (6.4): the visitor's pages so far belong to that lead and customer.
 * The lead timeline gets one line with the visit summary. A visitor already linked to another lead stays with it.
 */
export async function linkVisitor(tx: Tx, vid: unknown, leadId: string | null, customerId: string | null, via: string) {
  if (!validVisitorId(vid) || !leadId) return null;
  const v = await tx.visitor.findFirst({ where: { vid } });
  if (!v) return null;
  if (v.leadId && v.leadId !== leadId) return null;
  const first = !v.leadId;
  await tx.visitor.update({ where: { id: v.id }, data: { leadId, customerId: customerId ?? v.customerId, identifiedAt: v.identifiedAt ?? new Date() } });
  if (first) {
    const lead = await tx.lead.findUnique({ where: { id: leadId } });
    if (lead) {
      const pages = `${v.pageviews} page${v.pageviews === 1 ? '' : 's'} over ${v.visits} visit${v.visits === 1 ? '' : 's'}`;
      const from = v.firstReferrer ? ` (first came from ${v.firstReferrer})` : '';
      await tx.leadActivity.create({ data: activity(lead, null, { type: 'remark', remark: `Website visitor before this enquiry (${via}): ${pages}${from}`, data: { visitorId: v.id, pageviews: v.pageviews, visits: v.visits } }) });
    }
  }
  return v.id;
}

export interface GstLookup { legalName: string | null; tradeName: string | null; status: string | null; address: string | null }

/**
 * Looks a GSTIN up with the provider set in GST_LOOKUP_URL (GET <url>/<gstin>, Bearer GST_LOOKUP_KEY). Reads the common
 * answer shapes: GST portal style (lgnm, tradeNam, sts, pradr.adr) and plain (legalName, tradeName, status, address).
 * Not set up: 'not_set_up'. The provider is chosen by the operator, never by a user, so no address checks are needed.
 */
export async function gstLookup(gstin: string): Promise<GstLookup | 'not_set_up' | 'failed'> {
  const base = process.env.GST_LOOKUP_URL?.replace(/\/$/, '');
  if (!base) return 'not_set_up';
  try {
    const r = await fetch(`${base}/${encodeURIComponent(gstin)}`, { headers: { Accept: 'application/json', ...(process.env.GST_LOOKUP_KEY ? { Authorization: `Bearer ${process.env.GST_LOOKUP_KEY}` } : {}) }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return 'failed';
    const body = (await r.json()) as Record<string, unknown>;
    const d = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
    const s = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const pradr = d.pradr as { adr?: unknown } | undefined;
    const out = { legalName: s(d.lgnm ?? d.legalName ?? d.legal_name), tradeName: s(d.tradeNam ?? d.tradeName ?? d.trade_name), status: s(d.sts ?? d.status, 40), address: s(pradr?.adr ?? d.address, 500) };
    return out.legalName || out.tradeName ? out : 'failed';
  } catch (e) {
    new Logger('GstLookup').warn(`GST lookup failed: ${(e as Error).message}`);
    return 'failed';
  }
}

type CustomerRow = { id: string; email: string | null; gstin: string | null; company: string | null; companyDomain: string | null; stateCode: string | null; billingAddress: string | null };

/** What enrichment would fill on a customer: only blank fields, never typed ones (the GST status is always refreshed). */
export function enrichChanges(c: CustomerRow, lookup: GstLookup | null): Prisma.CustomerUpdateInput {
  const data: Prisma.CustomerUpdateInput = {};
  const mail = companyFromEmail(c.email);
  if (mail && !c.companyDomain) data.companyDomain = mail.domain;
  const g = parseGstin(c.gstin);
  if (g.valid && !c.stateCode) data.stateCode = g.stateCode;
  if (lookup) {
    data.gstLegalName = lookup.legalName; data.gstTradeName = lookup.tradeName; data.gstStatus = lookup.status;
    if (!c.billingAddress && lookup.address) data.billingAddress = lookup.address;
    if (!c.company) data.company = lookup.tradeName || lookup.legalName;
  }
  if (!c.company && !data.company && mail) data.company = mail.company;
  return data;
}
