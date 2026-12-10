import type { Tx } from '@ubos/database';
import { channelOf, type Attribution } from '@ubos/shared';

/** Records one enquiry's origin (UTM tags, click ids, referrer, page) and the channel it counts under. */
export function recordTouch(tx: Tx, t: { tenantId: string; workspaceId: string; leadId: string; kind: 'created' | 'repeat'; via?: string | null; source?: string | null; attribution?: Attribution }) {
  const a = t.attribution ?? {};
  return tx.leadTouch.create({
    data: {
      tenantId: t.tenantId, workspaceId: t.workspaceId, leadId: t.leadId, kind: t.kind, via: t.via?.slice(0, 120) ?? null, source: t.source ?? null,
      channel: channelOf(a, t.source), utmSource: a.utm_source ?? null, utmMedium: a.utm_medium ?? null, utmCampaign: a.utm_campaign ?? null, utmTerm: a.utm_term ?? null,
      utmContent: a.utm_content ?? null, gclid: a.gclid ?? null, fbclid: a.fbclid ?? null, referrer: a.referrer ?? null, landingPage: a.landing_page ?? null,
    },
  });
}
