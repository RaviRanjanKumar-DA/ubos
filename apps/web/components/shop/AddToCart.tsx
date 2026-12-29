'use client';

import { useState } from 'react';
import { productPath, type StoreProduct } from '@ubos/shared';
import { useCart } from '@/lib/cart';
import { shopSay, type ShopPlace } from '@/lib/shop';
import { Main, MAIN, Stepper } from './bits';

/** Size or colour, how many, and into the cart. Each size has a page of its own, so its link can be shared. */
export function AddToCart({ place, product: p, all }: { place: ShopPlace; product: StoreProduct; all: StoreProduct[] }) {
  const t = shopSay(place.language), cart = useCart(place), [qty, setQty] = useState(1), had = cart.items.find((i) => i.id === p.id)?.qty ?? 0, max = Math.min(1000, p.left ?? 1000) - had;
  return (
    <div className="mt-5">
      {all.length > 1 && (
        <nav aria-label={t('Choose')} className="mb-5 flex flex-wrap gap-2">
          {all.map((x) => <a key={x.id} href={`${place.base}${productPath(x)}`} aria-current={x.id === p.id ? 'true' : undefined} className={`rounded-lg border-2 border-solid px-4 py-2 no-underline ${x.id === p.id ? 'border-[var(--shop)] font-semibold' : 'border-neutral-300'} ${x.left === 0 ? 'text-neutral-500 line-through' : 'text-neutral-900'}`}>{x.variant ?? x.name}</a>)}
        </nav>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {max > 0 && <Stepper value={Math.min(qty, max)} max={max} onChange={setQty} less={t('Less')} more={t('More')} />}
        {p.left !== 0 && <Main disabled={!cart.ready || max <= 0} onClick={() => { cart.put(p.id, had + Math.min(qty, max)); setQty(1); }}>{t('Add to cart')}</Main>}
      </div>
      {had > 0 && <p role="status" className="mb-0 mt-4 flex flex-wrap items-center gap-3"><span>{t('In your cart')}: {had}</span><a className={`${MAIN} py-2`} href={`${place.base}/cart`}>{t('Go to the cart')}</a></p>}
    </div>
  );
}
