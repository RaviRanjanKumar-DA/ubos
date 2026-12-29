import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { groupProducts, productIdIn, productPath, STORE_LIMITS, whatsappLink } from '@ubos/shared';
import { JsonLd } from '@/components/JsonLd';
import { PLAIN } from '@/lib/customer-site';
import { priceInr } from '@/lib/money';
import { PUBLIC_API } from '@/lib/public-api';
import { photoUrl, shopSay, type ShopData, type ShopPlace } from '@/lib/shop';
import { readProduct } from '@/lib/shop-data';
import { AddToCart } from './AddToCart';
import { CartLink } from './CartLink';
import { CartPage } from './CartPage';
import { OrderPage } from './OrderPage';
import { ProductPhotos } from './ProductPhotos';
import { ShopList } from './ShopList';
import { ShopTerms } from './ShopTerms';

type View = { kind: 'home' | 'cart' | 'terms' } | { kind: 'product'; id: string } | { kind: 'order'; token: string } | null;
/** The pages of a shop, wherever it lives. */
export function shopView(d: ShopData, path: string[]): View {
  if (!path.length) return { kind: 'home' };
  if (path.length === 1 && (path[0] === 'cart' || path[0] === 'terms')) return { kind: path[0] };
  if (isOrder(path)) return { kind: 'order', token: path[1] };
  const id = path.length === 2 && path[0] === 'p' ? productIdIn(decodeURIComponent(path[1])) : null;
  return id && d.products.some((p) => p.id === id) ? { kind: 'product', id } : null;
}
export async function shopMeta(d: ShopData, place: ShopPlace, path: string[]): Promise<Metadata> {
  const v = shopView(d, path), s = d.store, t = shopSay(s.language);
  if (!v) return { ...PLAIN, title: { absolute: s.name }, robots: { index: false } };
  if (v.kind === 'cart' || v.kind === 'order') return { ...PLAIN, title: { absolute: `${v.kind === 'cart' ? t('Cart') : t('Your order')} | ${s.name}` }, robots: { index: false }, referrer: 'no-referrer', openGraph: null, twitter: null };
  const p = v.kind === 'product' ? d.products.find((x) => x.id === v.id)! : null, more = p && (await readProduct(place.org, place.slug, p.id));
  const title = p ? `${p.group ?? p.name} | ${s.name}` : v.kind === 'terms' ? `${t('Delivery, returns and contact')} | ${s.name}` : s.name, description = (more?.description ?? s.intro ?? s.name).replace(/\s+/g, ' ').slice(0, 160);
  const url = `${d.home}${p ? productPath(p) : v.kind === 'terms' ? '/terms' : ''}`, photo = (p ? p.photos : d.products.find((x) => x.photos.length)?.photos)?.[0], images = photo ? [photoUrl(PUBLIC_API, place, photo)] : undefined;
  return { ...PLAIN, title: { absolute: title }, description, alternates: { canonical: url }, openGraph: { type: 'website', siteName: s.name, title, description, url, images }, twitter: { card: images ? 'summary_large_image' : 'summary', title, description }, icons: { icon: 'data:,' } };
}

/** An order can still be opened when its shop has closed. */
export const isOrder = (path: string[]) => path.length === 2 && path[0] === 'o';
export const OLD_ORDER: Metadata = { ...PLAIN, title: { absolute: 'Order' }, robots: { index: false }, referrer: 'no-referrer', openGraph: null, twitter: null };
export const OldOrder = ({ place, token }: { place: ShopPlace; token: string }) => <div className="min-h-screen bg-white text-neutral-900" style={{ ['--shop' as string]: '#1f2937', ['--shop-ink' as string]: '#ffffff' }}><div className="mx-auto w-full max-w-6xl px-4 py-8"><OrderPage place={place} token={token} closed /></div></div>;

/** What stands inside the frame: the shop's own (ShopFrame) or that of the business's website. */
export async function ShopPage({ d, place, path }: { d: ShopData; place: ShopPlace; path: string[] }) {
  const v = shopView(d, path), s = d.store, t = shopSay(s.language);
  if (!v) return null;
  const wrap = (node: ReactNode) => <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-5 md:py-8" style={{ ['--shop' as string]: s.color, ['--shop-ink' as string]: s.ink }}>{node}</div>;
  const bar = <div className="mb-5 flex items-center justify-between gap-4"><a href={place.base || '/'} className="font-semibold text-inherit">{t('All products')}</a><CartLink place={place} /></div>;
  if (v.kind === 'home') return wrap(
    <>
      <div className="mb-5 flex items-start justify-between gap-4"><div><h1 className="m-0 text-2xl font-bold md:text-3xl">{s.name}</h1>{s.intro && <p className="mb-0 mt-2 whitespace-pre-line text-neutral-700">{s.intro}</p>}</div><CartLink place={place} /></div>
      <ShopList place={place} products={d.products} />
      <Foot d={d} place={place} />
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Store', name: s.name, url: d.home, ...(d.seller?.address ? { address: d.seller.address } : {}), ...(d.seller?.phone ? { telephone: d.seller.phone } : {}) }} />
    </>);
  if (v.kind === 'cart') return wrap(<>{bar}<CartPage place={place} store={s} products={d.products} /></>);
  if (v.kind === 'order') return wrap(<>{bar}<OrderPage place={place} token={v.token} /></>);
  if (v.kind === 'terms') return wrap(<>{bar}<ShopTerms d={d} /></>);

  const p = d.products.find((x) => v.kind === 'product' && x.id === v.id)!, g = groupProducts(d.products).find((x) => x.all.some((y) => y.id === p.id))!, more = await readProduct(place.org, place.slug, p.id), save = p.mrpPaise - p.pricePaise;
  const facts = [
    s.ships && (s.shipPaise ? `${t('Delivery {amount}', { amount: priceInr(s.shipPaise) })}${s.freeFromPaise ? `, ${t('free from {amount}', { amount: priceInr(s.freeFromPaise) })}` : ''}` : t('Free delivery')), s.ships && (s.sendDays ? t('Leaves our shop within {n} days', { n: s.sendDays }) : t('Leaves our shop the same day')),
    s.pickup && t('Collect from our shop'), s.takesCod && t('Cash on delivery possible'), s.returnDays > 0 && t('Can be sent back within {n} days', { n: s.returnDays }), more?.madeIn && t('Made in {country}', { country: more.madeIn }),
  ].filter((x): x is string => !!x);
  return wrap(
    <>
      {bar}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-2 md:gap-10">
        <ProductPhotos urls={p.photos.map((x) => photoUrl(PUBLIC_API, place, x))} name={p.name} />
        <div>
          <h1 className="m-0 text-2xl font-bold md:text-3xl">{p.group ?? p.name}</h1>
          <p className="mb-1 mt-3 text-2xl font-bold">{priceInr(p.pricePaise)}{save > 0 && <s className="ml-3 text-base font-normal text-neutral-600">{priceInr(p.mrpPaise)}</s>}</p>
          <p className="m-0 text-sm text-neutral-600">{[save > 0 && t('You save {amount}', { amount: priceInr(save) }), !!more?.gstBp && t('Price includes GST')].filter(Boolean).join(' · ')}</p>
          {p.left !== null && p.left <= STORE_LIMITS.fewLeft && <p className={`mb-0 mt-3 font-semibold ${p.left ? 'text-amber-800' : 'text-red-700'}`}>{p.left ? t('Only {n} left', { n: p.left }) : t('Sold out')}</p>}
          <AddToCart place={place} product={p} all={g.all} />
          <ul className="m-0 mt-6 grid list-none gap-2 p-0 text-sm text-neutral-700">{facts.map((x) => <li key={x} className="flex gap-2"><span aria-hidden style={{ color: s.color }}>✓</span>{x}</li>)}</ul>
          {more?.description && <p className="mb-0 mt-6 whitespace-pre-line leading-relaxed">{more.description}</p>}
        </div>
      </div>
      <Foot d={d} place={place} />
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Product', name: p.name, ...(more?.description ? { description: more.description } : {}), ...(p.photos.length ? { image: p.photos.map((x) => photoUrl(PUBLIC_API, place, x)) } : {}), offers: { '@type': 'Offer', price: (p.pricePaise / 100).toFixed(2), priceCurrency: 'INR', availability: `https://schema.org/${p.left === 0 ? 'OutOfStock' : 'InStock'}`, url: `${d.home}${productPath(p)}`, seller: { '@type': 'Organization', name: s.name } } }} />
    </>);
}

/** The seller's name, address and the person for complaints, as the E-Commerce Rules of 2020 want them. */
function Foot({ d, place }: { d: ShopData; place: ShopPlace }) {
  const t = shopSay(d.store.language);
  return (
    <div className="mt-12 border-0 border-t border-solid border-neutral-200 pt-5 text-sm text-neutral-700">
      <p className="m-0"><a href={`${place.base}/terms`} className="font-semibold text-inherit">{t('Delivery, returns and contact')}</a></p>
      {d.seller && <p className="mb-0 mt-2">{[d.seller.legalName, d.seller.address, d.seller.gstin && `GSTIN ${d.seller.gstin}`].filter(Boolean).join(' · ')}</p>}
    </div>
  );
}

/** The frame of a shop on UBOS itself. On the business's website its own header and footer are used. */
export function ShopFrame({ d, place, children }: { d: ShopData; place: ShopPlace; children: ReactNode }) {
  const s = d.store, wa = s.whatsapp && whatsappLink(s.whatsapp);
  return (
    <div lang={s.language} className="flex min-h-screen flex-col bg-white text-neutral-900">
      <header className="px-4 py-3 md:px-5" style={{ background: s.color }}><div className="mx-auto max-w-6xl"><a href={place.base} className="text-lg font-bold no-underline" style={{ color: s.ink }}>{s.name}</a></div></header>
      <main className="flex-1">{children}</main>
      <footer className="px-5 py-6 text-center text-sm text-neutral-600">© {new Date().getFullYear()} {d.seller?.legalName ?? s.name}</footer>
      {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="fixed bottom-5 right-5 rounded-full bg-[#0b7a3e] px-5 py-3 font-semibold text-white no-underline shadow-lg">WhatsApp</a>}
    </div>
  );
}
