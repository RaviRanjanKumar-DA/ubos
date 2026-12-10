// Attribution: where each enquiry came from (UTM tags, ad click ids, referrer), the marketing channel it counts
// under, and the ROI maths for spend vs. leads, sales and money received.

export const CHANNELS: Record<string, string> = {
  facebook: 'Facebook / Instagram ads', google: 'Google Ads', seo: 'Google / Bing search (free)', social: 'Social media (free)',
  email: 'Email campaigns', whatsapp: 'WhatsApp', indiamart: 'IndiaMART', justdial: 'Justdial', sulekha: 'Sulekha',
  '99acres': '99acres', magicbricks: 'MagicBricks', housing: 'Housing.com', youtube: 'YouTube', linkedin: 'LinkedIn',
  website: 'Website (direct)', referral: 'Referral', walk_in: 'Walk-in', manual: 'Added by hand', other: 'Other',
};
export const ATTR_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'referrer', 'landing_page'] as const;
export type AttrField = (typeof ATTR_FIELDS)[number];
export type Attribution = Partial<Record<AttrField, string>>;

const clean = (v: unknown, max = 300) => (v === undefined || v === null ? undefined : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || undefined);

/** Picks attribution out of any incoming record (form post, webhook body, API call); Facebook lead-ad names count too. */
export function attributionFrom(record: Record<string, unknown> | null | undefined): Attribution {
  const r = record ?? {};
  const get = (...keys: string[]) => { for (const k of keys) { const v = clean(r[k]); if (v) return v; } return undefined; };
  const out: Attribution = {
    utm_source: get('utm_source', 'utmSource'), utm_medium: get('utm_medium', 'utmMedium'),
    utm_campaign: get('utm_campaign', 'utmCampaign', 'campaign_name', 'campaignName', 'ad_campaign_name'),
    utm_term: get('utm_term', 'utmTerm', 'keyword'), utm_content: get('utm_content', 'utmContent', 'ad_name', 'adName', 'adset_name'),
    gclid: get('gclid', 'wbraid', 'gbraid'), fbclid: get('fbclid'), referrer: get('referrer', 'referer', 'page_referrer'), landing_page: get('landing_page', 'page_url', 'landingPage'),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as Attribution;
}

const has = (s: string | undefined, ...words: string[]) => !!s && words.some((w) => s.includes(w));

/** The channel an enquiry counts under, from its attribution, falling back to the lead's source. */
export function channelOf(a: Attribution, leadSource?: string | null) {
  const src = (a.utm_source ?? '').toLowerCase(), med = (a.utm_medium ?? '').toLowerCase(), ls = (leadSource ?? '').toLowerCase(), ref = (a.referrer ?? '').toLowerCase();
  if (a.fbclid || has(src, 'facebook', 'instagram', 'meta') || ['fb', 'ig'].includes(src) || has(ls, 'facebook', 'instagram', 'fb_lead')) return 'facebook';
  if (a.gclid || has(src, 'google', 'adwords') || src === 'gads' || has(ls, 'google_ads', 'google_form', 'adwords')) return 'google';
  if (med === 'email' || src === 'ubos' || src === 'newsletter') return 'email';
  for (const k of ['indiamart', 'justdial', 'sulekha', '99acres', 'magicbricks', 'housing', 'youtube', 'linkedin', 'whatsapp']) if (src.includes(k) || ls.includes(k)) return k;
  if (src) return src.replace(/[^a-z0-9_]+/g, '_').slice(0, 40) || 'other';
  if (has(ref, 'google.', 'bing.', 'duckduckgo.', 'yahoo.')) return 'seo';
  if (has(ref, 'facebook.', 'instagram.', 'linkedin.', 't.co', 'twitter.', 'youtube.')) return 'social';
  if (has(ls, 'walk')) return 'walk_in';
  if (has(ls, 'referral', 'reference')) return 'referral';
  if (ls === 'manual' || ls === 'import' || ls === 'excel') return 'manual';
  if (has(ls, 'website', 'web_form', 'form', 'landing', 'chat')) return 'website';
  return ls ? ls.replace(/[^a-z0-9_]+/g, '_').slice(0, 40) : 'other';
}
export const channelLabel = (c: string) => CHANNELS[c] ?? c.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase());

export interface RoiRow { spendPaise: number; leads: number; won: number; revenuePaise: number; wonValuePaise: number }
/** Cost per lead, cost per sale, ROI and ROAS (null when they cannot be worked out). */
export function roiMetrics(r: RoiRow) {
  return {
    cplPaise: r.leads && r.spendPaise ? Math.round(r.spendPaise / r.leads) : null,
    cpsPaise: r.won && r.spendPaise ? Math.round(r.spendPaise / r.won) : null,
    conversion: r.leads ? Math.round((r.won / r.leads) * 1000) / 10 : 0,
    roi: r.spendPaise ? Math.round(((r.revenuePaise - r.spendPaise) / r.spendPaise) * 1000) / 10 : null, // %
    roas: r.spendPaise ? Math.round((r.revenuePaise / r.spendPaise) * 100) / 100 : null, // ×
  };
}

/** One ad-spend line from a CSV row: date, channel, campaign, amount (₹), clicks, impressions. */
export function parseSpendRow(row: Record<string, string>) {
  const pick = (...k: string[]) => { for (const key of Object.keys(row)) if (k.includes(key.trim().toLowerCase())) return String(row[key] ?? '').trim(); return ''; };
  const rawDate = pick('date', 'day');
  let day: string | null = null;
  const m1 = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/), m2 = rawDate.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m1) day = rawDate; else if (m2) day = `${m2[3]}-${m2[2].padStart(2, '0')}-${m2[1].padStart(2, '0')}`; // dd/mm/yyyy (India)
  if (day && Number.isNaN(Date.parse(`${day}T00:00:00Z`))) day = null;
  const channelRaw = pick('channel', 'source', 'platform').toLowerCase();
  const channel = channelRaw ? channelOf({ utm_source: channelRaw }) : '';
  const amount = Number(pick('amount', 'spend', 'cost', 'amount (₹)', 'amount_inr').replace(/[₹,\s]/g, ''));
  const int = (v: string) => (v ? Math.max(0, Math.round(Number(v.replace(/[,\s]/g, '')))) : null);
  const errors: string[] = [];
  if (!day) errors.push('date must be YYYY-MM-DD or DD/MM/YYYY');
  if (!channel) errors.push('channel is missing');
  if (!Number.isFinite(amount) || amount < 0) errors.push('amount must be a number');
  return { day, channel, campaign: pick('campaign', 'campaign name', 'campaign_name') || null, amountPaise: Number.isFinite(amount) ? Math.round(amount * 100) : 0, clicks: int(pick('clicks')), impressions: int(pick('impressions', 'impr')), errors };
}
