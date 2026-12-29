import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LandingView } from '@/components/marketing/LandingView';
import { siteShop, siteShopMeta } from '@/components/shop/SiteShop';
import { LiveSite } from '@/components/site/LiveSite';
import { PLAIN, pageOf, siteByHost, siteMetadata } from '@/lib/customer-site';

interface Props { params: Promise<{ host: string; path?: string[] }> }
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { host, path } = await params;
  const f = await siteByHost(host), origin = `https://${host}`;
  if (f?.kind === 'landing') return { ...PLAIN, title: { absolute: f.title }, description: f.description, alternates: { canonical: `${origin}/` }, openGraph: { type: 'website', title: f.title, description: f.description ?? undefined, url: `${origin}/` }, twitter: null, icons: { icon: 'data:,' } };
  const shop = await siteShopMeta(f, path);
  if (shop) return shop;
  const page = f && pageOf(f.site, path);
  return page ? siteMetadata(f.site, page, origin) : { ...PLAIN, title: { absolute: host }, description: null, openGraph: null, twitter: null };
}

/** A customer's own domain (8.9). The middleware sends every address of that domain here, so no UBOS page opens on it. */
export default async function OwnDomainPage({ params }: Props) {
  const { host, path } = await params;
  const f = await siteByHost(host);
  if (f?.kind === 'landing' && !path?.length) return <LandingView org={f.org} slug={f.slug} />;
  const shop = await siteShop(f, path, '');
  if (shop) return shop;
  const page = f?.kind === 'website' ? pageOf(f.site, path) : undefined;
  if (f?.kind !== 'website' || !page) notFound();
  return <LiveSite site={f.site} page={page} base="" origin={`https://${host}`} shop={!!f.shop} trackingKey={f.trackingKey} />;
}
