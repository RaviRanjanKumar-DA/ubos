'use client';

import { useState } from 'react';
import { CHECKOUT_LIMITS, splitParts } from '@ubos/shared';
import { api } from '@/lib/api';
import type { CheckoutData, CheckoutPageRow } from '@/lib/checkout';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';
import { Button, Field, Input, Message, Select } from '@/components/ui';

const text = (paise?: number | null) => (paise ? String(paise / 100) : '');
const PARTS = Array.from({ length: CHECKOUT_LIMITS.maxParts - 1 }, (_, i) => String(i + 2));

/** A new checkout page, or changes to one. */
export function PageForm({ page, data, onSaved, onCancel }: { page?: CheckoutPageRow; data: CheckoutData; onSaved: () => void; onCancel: () => void }) {
  const [f, setF] = useState({
    packageId: page?.package.id ?? '', title: page?.title ?? '', description: page?.description ?? '', price: text(page?.pricePaise), was: text(page?.wasPaise), takesCoupons: page?.takesCoupons ?? true, parts: String(page?.parts ?? ''), gapDays: String(page?.gapDays ?? 30),
    holdAccess: page?.holdAccess ?? true, graceDays: String(page?.graceDays ?? 3), offerId: page?.offerPackage?.id ?? '', offerPrice: text(page?.offerPaise), offerText: page?.offerText ?? '', isOpen: page?.isOpen ?? data.connected,
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }));
  const product = data.products.find((p) => p.id === f.packageId), paise = toPaise(f.price) ?? 0, parts = Number(f.parts);
  const pick = (id: string) => { const p = data.products.find((x) => x.id === id); set({ packageId: id, title: f.title || p?.name || '', price: f.price || text(p?.offerPaise ?? p?.mrpPaise) }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = {
      packageId: f.packageId, title: f.title, description: f.description.trim() || null, pricePaise: paise, wasPaise: toPaise(f.was), takesCoupons: f.takesCoupons, parts: parts || null, gapDays: Number(f.gapDays) || 30, holdAccess: f.holdAccess, graceDays: Number(f.graceDays) || 0,
      offerPackageId: f.offerId || null, offerPaise: f.offerId ? toPaise(f.offerPrice) : null, offerText: f.offerId ? f.offerText.trim() || null : null, isOpen: f.isOpen,
    };
    try { await api(`/api/v1/checkout/pages${page ? `/${page.id}` : ''}`, { method: page ? 'PATCH' : 'POST', body }); onSaved(); } catch (x) { setErr(t(errorText(x))); setBusy(false); }
  };
  const products = (extra?: { id: string; name: string } | null) => (extra && !data.products.some((p) => p.id === extra.id) ? [extra, ...data.products] : data.products).map((p): [string, string] => [p.id, p.name]);
  const tick = (k: 'takesCoupons' | 'holdAccess' | 'isOpen', label: string, hint?: string, disabled?: boolean) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" disabled={disabled} checked={f[k]} onChange={(e) => set({ [k]: e.target.checked })} /><span>{label}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span></label>
  );
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Product')} hint={product?.trackStock ? t('Sales here do not take it out of stock or ship it. Do that by hand.') : undefined}><Select required value={f.packageId} onChange={(e) => pick(e.target.value)} options={[['', t('Choose…')], ...products(page?.package)]} /></Field>
        <Field label={t('Heading of the page')}><Input required minLength={2} maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label={t('Price in ₹, GST included')}><Input required type="number" min={1} step={1} inputMode="numeric" value={f.price} onChange={(e) => set({ price: e.target.value })} /></Field>
        <Field label={t('Usual price in ₹ (optional)')} hint={t('Shown struck through. Use only a price you really charged.')}><Input type="number" min={1} step={1} inputMode="numeric" value={f.was} onChange={(e) => set({ was: e.target.value })} /></Field>
      </div>
      <Field label={t('What the buyer gets')}><textarea className="input h-auto! py-2" rows={4} maxLength={5000} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>

      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="mb-2 p-0 font-medium">{t('Payment in parts')}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('Number of parts')} hint={parts > 1 && paise ? t('{first} at once, then {next} each time.', { first: inr(splitParts(paise, parts)[0]), next: inr(splitParts(paise, parts)[1]) }) : undefined}><Select value={f.parts} onChange={(e) => set({ parts: e.target.value })} options={[['', t('Only everything at once')], ...PARTS.map((n): [string, string] => [n, t('{n} parts', { n })])]} /></Field>
          {parts > 1 && <Field label={t('Days between two parts')}><Input type="number" min={CHECKOUT_LIMITS.minGapDays} max={CHECKOUT_LIMITS.maxGapDays} value={f.gapDays} onChange={(e) => set({ gapDays: e.target.value })} /></Field>}
          {parts > 1 && f.holdAccess && <Field label={t('Days of grace')}><Input type="number" min={0} max={CHECKOUT_LIMITS.maxGraceDays} value={f.graceDays} onChange={(e) => set({ graceDays: e.target.value })} /></Field>}
        </div>
        {parts > 1 && tick('holdAccess', t('Close the access when a part is late'), t('It opens again by itself as soon as the part is paid.'))}
      </fieldset>

      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="mb-2 p-0 font-medium">{t('A second offer on the page')}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Offer this too')} hint={t('The buyer ticks it themselves. It is never ticked beforehand.')}><Select value={f.offerId} onChange={(e) => { const p = data.products.find((x) => x.id === e.target.value); set({ offerId: e.target.value, offerPrice: text(p?.offerPaise ?? p?.mrpPaise) }); }} options={[['', t('Nothing')], ...products(page?.offerPackage).filter(([id]) => id !== f.packageId)]} /></Field>
          {f.offerId && <Field label={t('Its price here in ₹, GST included')}><Input required type="number" min={1} step={1} inputMode="numeric" value={f.offerPrice} onChange={(e) => set({ offerPrice: e.target.value })} /></Field>}
        </div>
        {f.offerId && <Field label={t('Why they should take it (optional)')}><Input maxLength={500} value={f.offerText} onChange={(e) => set({ offerText: e.target.value })} /></Field>}
      </fieldset>

      {tick('takesCoupons', t('Coupons can be used on this page'))}
      {tick('isOpen', t('The page is open'), data.connected ? undefined : t('Connect Razorpay first.'), !data.connected && !f.isOpen)}
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button><Button type="button" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button></div>
    </form>
  );
}
