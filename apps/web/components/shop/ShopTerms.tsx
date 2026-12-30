import type { ReactNode } from 'react';
import { priceInr } from '@/lib/money';
import { shopSay, type ShopData } from '@/lib/shop';

/** Seller, delivery, payment, returns and complaints: what the Consumer Protection (E-Commerce) Rules, 2020 ask a shop to show. */
export function ShopTerms({ d }: { d: ShopData }) {
  const s = d.store, t = shopSay(s.language);
  const part = (title: string, lines: ReactNode[]) => <section className="mt-7"><h2 className="m-0 mb-2 text-lg font-bold">{title}</h2>{lines.filter(Boolean).map((l, i) => <p key={i} className="mb-0 mt-1.5 whitespace-pre-line leading-relaxed">{l}</p>)}</section>;
  return (
    <div className="max-w-2xl">
      <h1 className="m-0 text-2xl font-bold">{t('Delivery, returns and contact')}</h1>
      {d.seller && part(t('Who sells here'), [d.seller.legalName, d.seller.address, d.seller.gstin && `GSTIN ${d.seller.gstin}`, d.seller.phone, d.seller.email])}
      {part(t('Delivery'), [
        s.ships && t(s.everywhere ? 'We send goods to all of India.' : 'We send goods to chosen PIN codes. The cart tells you whether we come to yours.'), s.ships && [s.shipPaise ? t('Delivery costs {amount}.', { amount: priceInr(s.shipPaise) }) : t('Delivery is free.'), s.shipPaise > 0 && s.freeFromPaise !== null && t('It is free from {amount}.', { amount: priceInr(s.freeFromPaise) })].filter(Boolean).join(' '),
        s.ships && (s.sendDays ? t('Leaves our shop within {n} days', { n: s.sendDays }) : t('Leaves our shop the same day')), s.pickup && [t('Collect from our shop'), s.pickupText].filter(Boolean).join(': '), s.minOrderPaise > 0 && t('Smallest order {amount}', { amount: priceInr(s.minOrderPaise) }),
      ])}
      {part(t('Payment'), [s.takesOnline && t('Online with UPI, card or net banking (Razorpay).'), s.takesCod && (s.codMaxPaise ? t('Cash on delivery, up to {amount}.', { amount: priceInr(s.codMaxPaise) }) : t('Cash on delivery.')), s.takesCod && s.codFeePaise > 0 && t('Cash on delivery costs {amount} more.', { amount: priceInr(s.codFeePaise) })])}
      {part(t('Returns'), [t('You can cancel free of charge until the goods have left our shop.'), s.returnDays > 0 && t('You can ask to send goods back within {n} days after they arrived, on the page of your order.', { n: s.returnDays }), t('Goods that arrive damaged, faulty or not as described are always taken back. Please write to us.'), t('What you paid is paid back once the goods are with us, or at once when you cancel before they are sent.'), s.returnText])}
      {s.careName && part(t('Complaints'), [t('If something is not right, please contact {name}. We answer within 48 hours and settle it within a month.', { name: s.careName }), s.careMobile && <a className="text-inherit" href={`tel:${s.careMobile}`}>{s.careMobile}</a>, s.careEmail && <a className="text-inherit" href={`mailto:${s.careEmail}`}>{s.careEmail}</a>])}
    </div>
  );
}
