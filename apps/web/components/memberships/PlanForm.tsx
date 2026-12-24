'use client';

import { useState } from 'react';
import { MEMBERSHIP_EVERIES, MEMBERSHIP_EVERY, needsApprovalEachTime, type MembershipEvery } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import type { Plan, PlanList } from '@/lib/memberships';
import { Button, Field, Input, Message, Select } from '@/components/ui';

/** A new plan, or changes to one. */
export function PlanForm({ plan, products, connected, onSaved, onCancel }: { plan?: Plan; products: PlanList['products']; connected: boolean; onSaved: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ packageId: plan?.package.id ?? '', name: plan?.name ?? '', description: plan?.description ?? '', price: plan ? String(plan.pricePaise / 100) : '', every: plan?.every ?? ('monthly' as MembershipEvery), cycles: plan?.cycles ? String(plan.cycles) : '', trialDays: String(plan?.trialDays ?? 0), graceDays: String(plan?.graceDays ?? 3), isOpen: plan?.isOpen ?? false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }));
  const paise = toPaise(f.price) ?? 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = { packageId: f.packageId, name: f.name, description: f.description.trim() || null, pricePaise: paise, every: f.every, cycles: f.cycles ? Number(f.cycles) : null, trialDays: Number(f.trialDays || 0), graceDays: Number(f.graceDays || 0), isOpen: f.isOpen };
    try { await api(`/api/v1/memberships/plans${plan ? `/${plan.id}` : ''}`, { method: plan ? 'PATCH' : 'POST', body }); onSaved(); } catch (x) { setErr(t(errorText(x))); setBusy(false); }
  };
  const same = products.some((p) => p.id === f.packageId) || !plan ? products : [{ ...plan.package }, ...products];
  const gives = products.find((p) => p.id === f.packageId);
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Product')} hint={gives?.accessKind === 'none' ? t('This product gives no access, so only the payment is collected.') : t('Its access stays open while the member pays.')}>
          <Select required value={f.packageId} onChange={(e) => set({ packageId: e.target.value, name: f.name || (products.find((p) => p.id === e.target.value)?.name ?? '') })} options={[['', t('Choose…')], ...same.map((p): [string, string] => [p.id, p.name])]} />
        </Field>
        <Field label={t('Name members see')}><Input required minLength={2} maxLength={100} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label={t('Price in ₹, GST included')} hint={needsApprovalEachTime(paise) ? t('Above ₹15,000 the customer has to approve every payment. This is an RBI rule.') : plan && plan.members > 0 && paise !== plan.pricePaise ? t('Only for new members. The {n} you have keep their price.', { n: plan.members }) : undefined}>
          <Input required type="number" min={1} step={1} inputMode="numeric" value={f.price} onChange={(e) => set({ price: e.target.value })} />
        </Field>
        <Field label={t('How often')}><Select value={f.every} onChange={(e) => set({ every: e.target.value as MembershipEvery })} options={MEMBERSHIP_EVERIES.map((k): [string, string] => [k, t(MEMBERSHIP_EVERY[k].label)])} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('Number of payments')} hint={t('Empty: until it is cancelled.')}><Input type="number" min={2} max={520} value={f.cycles} onChange={(e) => set({ cycles: e.target.value })} /></Field>
        <Field label={t('Free days at the start')}><Input type="number" min={0} max={90} value={f.trialDays} onChange={(e) => set({ trialDays: e.target.value })} /></Field>
        <Field label={t('Days of grace')} hint={t('Access stays open this long after the paid period, in case a payment is late.')}><Input type="number" min={0} max={30} value={f.graceDays} onChange={(e) => set({ graceDays: e.target.value })} /></Field>
      </div>
      <Field label={t('What the member gets')}><textarea className="input" rows={3} maxLength={2000} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" disabled={!connected && !f.isOpen} checked={f.isOpen} onChange={(e) => set({ isOpen: e.target.checked })} /><span>{t('Open a page where people can join by themselves')}<span className="block text-xs text-muted-foreground">{t('You get a link to share. Everyone who joins also becomes a lead.')}</span></span></label>
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button><Button type="button" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button></div>
    </form>
  );
}
