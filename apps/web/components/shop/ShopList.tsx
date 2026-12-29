'use client';

import { useMemo, useState } from 'react';
import { groupProducts, productPath, type StoreProduct } from '@ubos/shared';
import { priceInr } from '@/lib/money';
import { PUBLIC_API } from '@/lib/public-api';
import { photoUrl, shopSay, type ShopPlace } from '@/lib/shop';
import { FIELD, Plain } from './bits';
import { NoPhoto } from './ProductPhotos';

const STEP = 48;
/** Search, groups and all products. Sizes of one thing are one card. */
export function ShopList({ place, products }: { place: ShopPlace; products: StoreProduct[] }) {
  const t = shopSay(place.language), [q, setQ] = useState(''), [cat, setCat] = useState<string | null>(null), [most, setMost] = useState(STEP);
  const all = useMemo(() => groupProducts(products), [products]), cats = useMemo(() => [...new Set(products.map((p) => p.category).filter((c): c is string => !!c))], [products]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), rows = all.filter((g) => (!cat || g.all.some((p) => p.category === cat)) && words.every((w) => g.all.some((p) => `${p.name} ${p.group ?? ''} ${p.variant ?? ''} ${p.category ?? ''}`.toLowerCase().includes(w))));
  const pick = (c: string | null) => { setCat(c); setMost(STEP); };
  return (
    <>
      {all.length > 6 && <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setMost(STEP); }} placeholder={t('Search products')} aria-label={t('Search products')} className={`${FIELD} mb-4 max-w-md`} />}
      {cats.length > 1 && <div className="mb-5 flex flex-wrap gap-2">{[null, ...cats].map((c) => <button key={c ?? ''} type="button" aria-pressed={cat === c} onClick={() => pick(c)} className={`cursor-pointer rounded-full border border-solid px-4 py-1.5 text-sm [font-family:inherit] ${cat === c ? 'border-[var(--shop)] bg-[var(--shop)] text-[var(--shop-ink)]' : 'border-neutral-300 bg-white text-neutral-900'}`}>{c ?? t('All products')}</button>)}</div>}
      <ProductCards place={place} rows={rows.slice(0, most)} />
      {!rows.length && <p className="text-neutral-700">{t('Nothing found.')}</p>}
      {rows.length > most && <p className="mt-6 text-center"><Plain onClick={() => setMost(most + STEP)}>{t('More')}</Plain></p>}
    </>
  );
}

/** One card for each thing, with its lowest price. */
function ProductCards({ place, rows }: { place: ShopPlace; rows: ReturnType<typeof groupProducts<StoreProduct>> }) {
  const t = shopSay(place.language);
  return (
    <ul className="m-0 grid list-none grid-cols-[repeat(2,minmax(0,1fr))] gap-3 p-0 md:grid-cols-3 md:gap-5 lg:grid-cols-4">
      {rows.map(({ name, main: p, all }) => {
        const photo = p.photos[0] ?? all.find((x) => x.photos.length)?.photos[0], from = new Set(all.map((x) => x.pricePaise)).size > 1;
        return (
          <li key={p.id}>
            <a href={`${place.base}${productPath(p)}`} className="block text-neutral-900 no-underline">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {photo ? <img src={photoUrl(PUBLIC_API, place, photo)} alt="" loading="lazy" decoding="async" className="block aspect-square w-full rounded-xl bg-neutral-100 object-cover" /> : <NoPhoto name={name} />}
              <span className="mt-2 line-clamp-2 leading-snug">{name}</span>
              <span className="mt-1 block font-bold">{priceInr(from ? Math.min(...all.map((x) => x.pricePaise)) : p.pricePaise)}{from ? '+' : p.mrpPaise > p.pricePaise && <s className="ml-2 text-sm font-normal text-neutral-600">{priceInr(p.mrpPaise)}</s>}</span>
              {all.every((x) => x.left === 0) ? <span className="text-sm font-semibold text-red-700">{t('Sold out')}</span> : all.length > 1 && <span className="text-sm text-neutral-600">{t('{n} choices', { n: all.length })}</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
