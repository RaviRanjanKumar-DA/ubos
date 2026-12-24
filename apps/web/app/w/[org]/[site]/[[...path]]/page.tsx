import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LiveSite } from '@/components/site/LiveSite';
import { SITE } from '@/lib/seo';
import { pageOf, siteBySlug, siteMetadata } from '@/lib/customer-site';

interface Props { params: Promise<{ org: string; site: string; path?: string[] }> }
export const dynamic = 'force-dynamic';

async function read({ params }: Props) {
  const { org, site, path } = await params;
  const f = await siteBySlug(org, site);
  const page = f?.kind === 'website' ? pageOf(f.site, path) : undefined;
  if (f?.kind !== 'website' || !page) return null;
  const base = `/w/${f.site.org}/${f.site.slug}`;
  return { f, page, base, origin: f.domain ? `https://${f.domain}` : `${SITE.url}${base}` };
}

export async function generateMetadata(p: Props): Promise<Metadata> {
  const r = await read(p);
  return r ? siteMetadata(r.f.site, r.page, r.origin) : {};
}

/** A customer's website on the UBOS address (8.9); search engines are sent to its own domain when it has one. */
export default async function WebsitePage(p: Props) {
  const r = await read(p);
  if (!r) notFound();
  return <LiveSite site={r.f.site} page={r.page} base={r.base} origin={r.origin} trackingKey={null} />;
}
