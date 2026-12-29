import { priceInr } from '@/lib/money';
import type { Say } from '@/lib/shop';

/** What the money is made of: the rules want every part shown before the buyer orders. */
export function ShopSum({ t, o, gst = false }: { t: Say; o: { goodsPaise: number; offPaise: number; shipPaise: number; codPaise: number; totalPaise: number; way: 'ship' | 'pickup'; coupon?: string | null; gstPaise?: number }; gst?: boolean }) {
  const row = (label: string, value: string, strong = false) => <div className={`flex justify-between gap-4 ${strong ? 'mt-1 border-0 border-t border-solid border-neutral-300 pt-3 text-lg font-bold' : ''}`}><dt>{label}</dt><dd className="m-0 whitespace-nowrap">{value}</dd></div>;
  const rounded = o.totalPaise - (o.goodsPaise - o.offPaise + o.shipPaise + o.codPaise);
  return (
    <dl className="m-0 grid gap-2">
      {row(t('Goods'), priceInr(o.goodsPaise))}
      {o.offPaise > 0 && row(`${t('Coupon')}${o.coupon ? ` ${o.coupon}` : ''}`, priceInr(-o.offPaise))}
      {o.way === 'ship' && row(t('Delivery'), o.shipPaise ? priceInr(o.shipPaise) : t('Free'))}
      {o.codPaise > 0 && row(t('Cash on delivery fee'), priceInr(o.codPaise))}
      {rounded !== 0 && row(t('Rounding'), priceInr(rounded))}
      {row(t('Total, GST included'), priceInr(o.totalPaise), true)}
      {gst && !!o.gstPaise && <div className="flex justify-between gap-4 text-sm text-neutral-600"><dt>{t('GST in it')}</dt><dd className="m-0">{priceInr(o.gstPaise)}</dd></div>}
    </dl>
  );
}
