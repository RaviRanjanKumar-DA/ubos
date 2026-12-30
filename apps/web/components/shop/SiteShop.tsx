import type { Metadata } from 'next';
import { SiteShell } from '@/components/site/SiteShell';
import type { FoundSite } from '@/lib/customer-site';
import { readShop } from '@/lib/shop-data';
import { OldOrder, ShopPage, shopMeta, shopView, isOrder, OLD_ORDER } from './ShopPage';

/** The shop inside a business's website, at /shop. A null answer means: this address is not the shop's. */
async function open(f: FoundSite | null, path: string[] | undefined) {
  if (f?.kind !== 'website' || path?.[0] !== 'shop') return null;
  const rest = path.slice(1), d = f.shop ? await readShop(f.site.org, f.shop) : null;
  return (d && shopView(d, rest)) || isOrder(rest) ? { f, d, rest } : null;
}
export async function siteShopMeta(f: FoundSite | null, path: string[] | undefined): Promise<Metadata | null> {
  const x = await open(f, path);
  return x && (x.d ? shopMeta(x.d, { org: x.f.site.org, slug: x.d.store.slug, base: '', language: x.d.store.language }, x.rest) : OLD_ORDER);
}
export async function siteShop(f: FoundSite | null, path: string[] | undefined, base: string) {
  const x = await open(f, path);
  if (!x) return null;
  const { org, language } = x.f.site;
  return (
    <SiteShell site={x.f.site} base={base} current="shop" shop={!!x.d}>
      {x.d ? <ShopPage d={x.d} place={{ org, slug: x.d.store.slug, base: `${base}/shop`, language: x.d.store.language }} path={x.rest} /> : <OldOrder place={{ org, slug: '', base, language }} token={x.rest[1]} />}
    </SiteShell>
  );
}
