'use client';

import { useCart } from '@/lib/cart';
import { shopSay, type ShopPlace } from '@/lib/shop';

export function CartLink({ place }: { place: ShopPlace }) {
  const { count } = useCart(place), t = shopSay(place.language);
  return <a href={`${place.base}/cart`} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-solid border-neutral-300 px-4 py-2 font-semibold text-neutral-900 no-underline">{t('Cart')}{count > 0 && <span className="min-w-6 rounded-full bg-[var(--shop)] px-1.5 text-center text-sm text-[var(--shop-ink)]">{count}</span>}</a>;
}
