import type { NextRequest } from 'next/server';
import { productPath } from '@ubos/shared';
import { siteByHost } from '@/lib/customer-site';
import { readShop } from '@/lib/shop-data';

/** sitemap.xml of a customer's own domain (the middleware sends it here). Page addresses hold only a-z, 0-9 and "-". */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ host: string }> }) {
  const { host } = await params;
  const f = await siteByHost(host).catch(() => null);
  if (f?.kind !== 'website') return new Response('Not found', { status: 404 });
  const shop = f.shop ? await readShop(f.site.org, f.shop).catch(() => null) : null;
  const urls = [...f.site.pages.map((p) => `/${p.slug}`), ...(shop ? ['/shop', '/shop/terms', ...shop.products.map((p) => `/shop${productPath(p)}`)] : [])].map((p) => `<url><loc>https://${host}${p}</loc></url>`).join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
