import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isOrder, OLD_ORDER, OldOrder, ShopFrame, ShopPage, shopMeta, shopView } from '@/components/shop/ShopPage';
import { readShop } from '@/lib/shop-data';

interface Props { params: Promise<{ org: string; store: string; path?: string[] }> }
export const dynamic = 'force-dynamic';

async function read({ params }: Props) {
  const { org, store, path = [] } = await params, d = await readShop(org, store);
  return { d, path, place: { org: decodeURIComponent(org), slug: store, base: `/s/${org}/${store}`, language: d?.store.language ?? ('en' as const) } };
}
export async function generateMetadata(p: Props): Promise<Metadata> {
  const { d, path, place } = await read(p);
  return d ? shopMeta(d, place, path) : isOrder(path) ? OLD_ORDER : {};
}

/** A business's online store (8.33) on the UBOS address. On its own website it stands under /shop (components/shop/SiteShop). */
export default async function StorePage(p: Props) {
  const { d, path, place } = await read(p);
  if (!d && isOrder(path)) return <OldOrder place={place} token={path[1]} />;
  if (!d || !shopView(d, path)) notFound();
  return <ShopFrame d={d} place={place}><ShopPage d={d} place={place} path={path} /></ShopFrame>;
}
