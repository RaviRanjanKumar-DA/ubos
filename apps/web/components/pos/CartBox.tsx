'use client';

import { offPct } from '@ubos/shared';
import { askText } from '@/components/Dialogs';
import { Icon } from '@/components/Icon';
import { Button } from '@/components/ui';
import { priced, readOff, rs, type Cart, type CartLine, type StartData } from '@/lib/pos';
import { t } from '@/lib/i18n';

/** The bill while it is being made. */
export function CartBox({ data, cart, onChange, onPay, onHold, held, onHeld }: { data: StartData; cart: Cart; onChange: (c: Cart) => void; onPay: () => void; onHold: () => void; held: number; onHeld: () => void }) {
  const { lines, bill } = priced(cart, data), pieces = cart.lines.reduce((n, l) => n + l.qty, 0);
  const set = (key: string, change: Partial<CartLine> | null) => onChange({ ...cart, lines: change ? cart.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) : cart.lines.filter((l) => l.key !== key) });
  const off = async (now: number, of: number, done: (paise: number) => void) => {
    const text = await askText(t('Discount in rupees, or with % (0 takes it away)'), now ? String(now / 100) : '');
    const paise = text === null ? null : readOff(text || '0', of);
    if (paise !== null) done(paise);
  };
  const lineOff = lines.reduce((n, l) => n + l.offPaise, 0);
  return (
    <section aria-label={t('Bill')} className="flex min-h-0 min-w-0 flex-col rounded-lg border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <b>{t('Bill')}{pieces ? ` · ${t('Pieces: {n}', { n: pieces })}` : ''}</b>
        <span className="flex gap-1">{held > 0 && <Button size="sm" variant="outline" onClick={onHeld}>{t('On hold ({n})', { n: held })}</Button>}{!!lines.length && <><Button size="sm" variant="ghost" onClick={onHold}>{t('Hold')}</Button><Button size="sm" variant="ghost" onClick={() => onChange({ lines: [], billOffPaise: 0 })}>{t('Empty')}</Button></>}</span>
      </div>
      <ul className="m-0 min-h-24 flex-1 list-none overflow-y-auto p-0">
        {!lines.length && <li className="muted px-4 py-6 text-center text-sm">{t('Scan the first product.')}</li>}
        {lines.map((l) => {
          const serial = l.product?.lotKind === 'serial', short = l.product && l.product.left !== null && l.product.left < l.qty;
          return (
            <li key={l.key} className="border-b border-border px-4 py-2">
              <div className="flex items-start justify-between gap-2"><span className="min-w-0 font-medium break-words">{l.name}</span><b className="whitespace-nowrap">{rs(l.qty * l.unitPaise - l.offPaise)}</b></div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                {serial ? <span>{t('Pieces: {n}', { n: l.qty })}</span> : (
                  <span className="flex items-center gap-1">
                    <Button size="sm" variant="outline" aria-label={t('One less of {name}', { name: l.name })} onClick={() => (l.qty > 1 ? set(l.key, { qty: l.qty - 1 }) : set(l.key, null))}>−</Button>
                    <input className="input h-8 w-14 px-1 text-center" inputMode="numeric" aria-label={t('How many of {name}', { name: l.name })} value={l.qty} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '').slice(0, 5)); set(l.key, { qty: Math.min(10_000, Math.max(1, n)) }); }} onFocus={(e) => e.target.select()} />
                    <Button size="sm" variant="outline" aria-label={t('One more of {name}', { name: l.name })} onClick={() => set(l.key, { qty: l.qty + 1 })}>+</Button>
                  </span>
                )}
                <span className="muted">× {rs(l.unitPaise)}</span>
                <button type="button" className="link-btn cursor-pointer border-0 bg-transparent p-0 text-sm text-brand underline [font-family:inherit]" onClick={() => off(l.offPaise, l.qty * l.unitPaise, (offPaise) => set(l.key, { offPaise }))}>{l.offPaise ? `−${rs(l.offPaise)}` : t('Discount')}</button>
                <button type="button" className="ml-auto flex cursor-pointer items-center border-0 bg-transparent p-1 text-muted-foreground" aria-label={t('Take out {name}', { name: l.name })} onClick={() => set(l.key, null)}><Icon name="trash" className="size-4" /></button>
              </div>
              {serial && <div className="mt-1 text-xs break-words text-muted-foreground">{t('Serial numbers')}: {l.serials.join(', ')}</div>}
              {short && <div className="mt-1 text-xs text-warn">{t('Only {n} in stock', { n: Math.max(0, l.product!.left!) })}</div>}
            </li>
          );
        })}
      </ul>
      <div className="border-t border-border px-4 py-3">
        {bill.offPaise > 0 && <div className="flex justify-between text-sm"><span>{t('Before discount')}</span><span>{rs(bill.shelfPaise)}</span></div>}
        <div className="flex justify-between text-sm">
          <button type="button" disabled={!lines.length} className="cursor-pointer border-0 bg-transparent p-0 text-sm text-brand underline [font-family:inherit] disabled:text-muted-foreground disabled:no-underline" onClick={() => off(cart.billOffPaise, bill.shelfPaise - lineOff, (billOffPaise) => onChange({ ...cart, billOffPaise }))}>{t('Discount on the bill')}</button>
          <span>{bill.offPaise ? `−${rs(bill.offPaise)} (${offPct(bill.shelfPaise, bill.offPaise)}%)` : ''}</span>
        </div>
        {bill.cgstPaise > 0 && <div className="muted flex justify-between text-sm"><span>{t('GST in it')}</span><span>{rs(bill.cgstPaise + bill.sgstPaise)}</span></div>}
        <Button className="mt-2 h-12 w-full justify-between text-lg" disabled={!lines.length} onClick={onPay}><span>{t('Take payment')}</span><span>{rs(bill.totalPaise)}</span></Button>
      </div>
    </section>
  );
}
