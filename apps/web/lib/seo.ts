import type { Metadata } from 'next';

/**
 * Brand and address used by every title, description, Open Graph tag, sitemap and schema.
 * The brand name is not final: change it here (or set NEXT_PUBLIC_SITE_NAME) and everything follows.
 * NEXT_PUBLIC_SITE_URL is the public website address, e.g. https://www.example.com (no trailing slash).
 */
export const SITE = {
  name: process.env.NEXT_PUBLIC_SITE_NAME || 'UBOS',
  legalName: process.env.NEXT_PUBLIC_LEGAL_NAME || process.env.NEXT_PUBLIC_SITE_NAME || 'UBOS',
  url: (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3030').replace(/\/+$/, ''),
  tagline: 'Unified Business Operating System',
  description:
    'CRM and business software for Indian businesses: leads, calling with recordings, WhatsApp, GST invoices, shop counter, online store, field sales, HR and reports in one system.',
  keywords: [
    'CRM software India',
    'lead management software',
    'sales CRM',
    'WhatsApp CRM',
    'calling CRM with call recording',
    'GST invoicing software',
    'POS billing software',
    'online store with GST billing',
    'bulk WhatsApp messages',
    'field sales tracking app',
    'HR and attendance software',
    'business management software',
    'small business CRM',
  ],
  locale: 'en_IN',
  /** Optional @handle for Twitter/X cards. */
  twitter: process.env.NEXT_PUBLIC_TWITTER_HANDLE || undefined,
  /** Optional public profile links (LinkedIn, X, YouTube...), comma separated. Used in the Organization schema. */
  sameAs: (process.env.NEXT_PUBLIC_SOCIAL_LINKS || '').split(',').map((s) => s.trim()).filter(Boolean),
  email: process.env.NEXT_PUBLIC_LEGAL_EMAIL || undefined,
};

/** Shortens text to a search-snippet length at a word boundary. */
export const clip = (t: string, n = 158) => (t.length <= n ? t : `${t.slice(0, t.lastIndexOf(' ', n - 1))}…`);

export const absUrl = (path = '/') => `${SITE.url}${path.startsWith('/') ? path : `/${path}`}`;

/** Pages that must never appear in search results: signed-in app, console, print views, private links. */
export const NOINDEX: Metadata['robots'] = { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } };

/** Drops the marketing description, keywords and share tags so they don't leak onto app or customer pages. */
const BLANK = { description: null, keywords: null, openGraph: null, twitter: null } satisfies Metadata;
/** Signed-in app, console, print views and private links: titled, never indexed. */
export const PRIVATE: Metadata = { ...BLANK, robots: NOINDEX };
/** A business's own public pages (forms, landing pages, events): indexable, without our marketing tags. */
export const TENANT_PUBLIC: Metadata = { ...BLANK, robots: { index: true, follow: true } };
/** Tab title in the signed-in app: "Leads | UBOS". */
export const appTitle = (t: string): Metadata => ({ title: { absolute: `${t} | ${SITE.name}` } });

/** Metadata for one public, indexable page: title, description, keywords, canonical, Open Graph and Twitter. */
export function pageMeta(p: { title?: string; description: string; path: string; keywords?: string[]; absoluteTitle?: boolean }): Metadata {
  const shown = p.title ? (p.absoluteTitle ? p.title : `${p.title} | ${SITE.name}`) : `${SITE.name} | ${SITE.tagline}`;
  return {
    title: p.title ? (p.absoluteTitle ? { absolute: p.title } : p.title) : { absolute: shown },
    description: p.description,
    keywords: [...(p.keywords ?? []), ...SITE.keywords],
    alternates: { canonical: p.path },
    openGraph: { type: 'website', siteName: SITE.name, locale: SITE.locale, url: p.path, title: shown, description: p.description },
    twitter: { card: 'summary_large_image', title: shown, description: p.description, ...(SITE.twitter ? { site: SITE.twitter } : {}) },
  };
}

/* ---------- JSON-LD (schema.org) ---------- */

export const orgSchema = () => ({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': absUrl('/#organization'),
  name: SITE.name,
  legalName: SITE.legalName,
  url: SITE.url,
  logo: absUrl('/icon-512.png'),
  description: SITE.description,
  ...(SITE.email ? { email: SITE.email } : {}),
  ...(SITE.sameAs.length ? { sameAs: SITE.sameAs } : {}),
});

export const websiteSchema = () => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': absUrl('/#website'),
  name: SITE.name,
  url: SITE.url,
  inLanguage: 'en-IN',
  publisher: { '@id': absUrl('/#organization') },
});

export const softwareSchema = (featureList: string[]) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  '@id': absUrl('/#software'),
  name: SITE.name,
  url: SITE.url,
  applicationCategory: 'BusinessApplication',
  applicationSubCategory: 'CRM',
  operatingSystem: 'Web, Android',
  description: SITE.description,
  featureList,
  offers: { '@type': 'Offer', url: absUrl('/pricing'), priceCurrency: 'INR', availability: 'https://schema.org/InStock' },
  publisher: { '@id': absUrl('/#organization') },
});

export const faqSchema = (faqs: { q: string; a: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
});

/** Breadcrumb trail; the home page is added first. */
export const breadcrumbSchema = (items: { name: string; path: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [{ name: 'Home', path: '/' }, ...items].map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: absUrl(it.path) })),
});

export const webPageSchema = (p: { name: string; description: string; path: string; type?: string }) => ({
  '@context': 'https://schema.org',
  '@type': p.type ?? 'WebPage',
  name: p.name,
  description: p.description,
  url: absUrl(p.path),
  inLanguage: 'en-IN',
  isPartOf: { '@id': absUrl('/#website') },
});
