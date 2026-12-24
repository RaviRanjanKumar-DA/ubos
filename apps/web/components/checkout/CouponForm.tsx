'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { dateValue, type CheckoutData, type CouponRow } from '@/lib/checkout';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import { Button, Field, Input, Message, Select } from '@/components/ui';

const text = (paise?: number | null) => (paise ? String(paise / 100) : '');

export function CouponForm({ coupon, products, onSaved, onCancel }: { coupon?: CouponRow; products: CheckoutData['products']; onSaved: () => void; onCancel: () => void }) {
  const [f, setF] = useState({
    code: coupon?.code ?? '', kind: coupon?.kind ?? 'percent', value: coupon ? String(coupon.kind === 'flat' ? coupon.value / 100 : coupon.value) : '', maxOff: text(coupon?.maxOffPaise), minOrder: text(coupon?.minOrderPaise), packageIds: coupon?.packageIds ?? [],
    from: dateValue(coupon?.startsAt ?? null), to: dateValue(coupon?.endsAt ?? null), maxUses: String(coupon?.maxUses ?? ''), perCustomer: coupon ? String(coupon.perCustomer ?? '') : '1', isActive: coupon?.isActive ?? true,
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = {
      code: f.code, kind: f.kind, value: f.kind === 'flat' ? toPaise(f.value) : Number(f.value), maxOffPaise: f.kind === 'percent' ? toPaise(f.maxOff) : null, minOrderPaise: toPaise(f.minOrder) ?? 0, packageIds: f.packageIds,
      startsAt: f.from ? `${f.from}T00:00:00+05:30` : null, endsAt: f.to ? `${f.to}T23:59:59+05:30` : null, maxUses: f.maxUses ? Number(f.maxUses) : null, perCustomer: f.perCustomer ? Number(f.perCustomer) : null, isActive: f.isActive,
    };
    try { await api(`/api/v1/checkout/coupons${coupon ? `/${coupon.id}` : ''}`, { method: coupon ? 'PATCH' : 'POST', body }); onSaved(); } catch (x) { setErr(t(errorText(x))); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={t('Code')}><Input required minLength={3} maxLength={30} autoCapitalize="characters" className="uppercase" placeholder="DIWALI10" value={f.code} onChange={(e) => set({ code: e.target.value })} /></Field>
        <Field label={t('Takes off')}><Select value={f.kind} onChange={(e) => set({ kind: e.target.value as CouponRow['kind'] })} options={[['percent', t('A percentage')], ['flat', t('A fixed amount in ₹')]]} /></Field>
        <Field label={f.kind === 'flat' ? t('Amount in ₹') : t('Percent')}><Input required type="number" min={1} max={f.kind === 'flat' ? undefined : 100} step={1} value={f.value} onChange={(e) => set({ value: e.target.value })} /></Field>
        {f.kind === 'percent' && <Field label={t('At most ₹ (optional)')}><Input type="number" min={1} step={1} value={f.maxOff} onChange={(e) => set({ maxOff: e.target.value })} /></Field>}
      </div>
      <div className="grid gap-3 sm:grid-cols-5">
        <Field label={t('From (optional)')}><Input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field>
        <Field label={t('Last day (optional)')}><Input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></Field>
        <Field label={t('Uses in all')} hint={t('Empty: no limit.')}><Input type="number" min={1} value={f.maxUses} onChange={(e) => set({ maxUses: e.target.value })} /></Field>
        <Field label={t('Uses per person')} hint={t('Empty: no limit.')}><Input type="number" min={1} max={1000} value={f.perCustomer} onChange={(e) => set({ perCustomer: e.target.value })} /></Field>
        <Field label={t('Smallest order in ₹')}><Input type="number" min={0} step={1} value={f.minOrder} onChange={(e) => set({ minOrder: e.target.value })} /></Field>
      </div>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1 p-0 text-sm">{t('For these products')} <span className="text-xs text-muted-foreground">{t('Nothing ticked: for all of them.')}</span></legend>
        <div className="flex max-h-48 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
          {products.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.packageIds.includes(p.id)} onChange={(e) => set({ packageIds: e.target.checked ? [...f.packageIds, p.id] : f.packageIds.filter((x) => x !== p.id) })} />{p.name}</label>)}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} />{t('The coupon can be used')}</label>
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button><Button type="button" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button></div>
    </form>
  );
}
