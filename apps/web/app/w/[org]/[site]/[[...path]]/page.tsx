import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { siteShop, siteShopMeta } from '@/components/shop/SiteShop';
import { LiveSite } from '@/components/site/LiveSite';
import { pagesUrl } from '@/lib/addresses';
import { pageOf, siteBySlug, siteMetadata } from '@/lib/customer-site';

interface Props { params: Promise<{ org: string; site: string; path?: string[] }> }
export const dynamic = 'force-dynamic';

async function find({ params }: Props) {
  const { org, site, path } = await params;
  return { f: await siteBySlug(org, site), path };
}
function read({ f, path }: Awaited<ReturnType<typeof find>>) {
  const page = f?.kind === 'website' ? pageOf(f.site, path) : undefined;
  if (f?.kind !== 'website' || !page) return null;
  const base = `/w/${f.site.org}/${f.site.slug}`;
  return { f, page, base, origin: f.domain ? `https://${f.domain}` : pagesUrl(base) };
}

export async function generateMetadata(p: Props): Promise<Metadata> {
  const x = await find(p), shop = await siteShopMeta(x.f, x.path);
  if (shop) return shop;
  const r = read(x);
  return r ? siteMetadata(r.f.site, r.page, r.origin) : {};
}

/** A customer's website on the UBOS address (8.9); search engines are sent to its own domain when it has one. */
export default async function WebsitePage(p: Props) {
  const x = await find(p), shop = await siteShop(x.f, x.path, x.f?.kind === 'website' ? `/w/${x.f.site.org}/${x.f.site.slug}` : '');
  if (shop) return shop;
  const r = read(x);
  if (!r) notFound();
  return <LiveSite site={r.f.site} page={r.page} base={r.base} origin={r.origin} shop={!!r.f.shop} trackingKey={null} />;
}
