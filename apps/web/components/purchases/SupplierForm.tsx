'use client';

import { useState } from 'react';
import { GST_STATES, MSME_KINDS } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { buy, type SupplierView } from '@/lib/purchases';

const TEXT = ['name', 'contactName', 'mobile', 'email', 'gstin', 'stateCode', 'address', 'udyam', 'upiId', 'ifsc', 'note'] as const;

/** A new supplier, or changes to one. Bank details only for who may pay. */
export function SupplierForm({ supplier, canPay, onDone, onClose }: { supplier?: SupplierView; canPay: boolean; onDone: (id: string) => void; onClose: () => void }) {
  const [f, setF] = useState<Record<string, string>>({ ...Object.fromEntries(TEXT.map((k) => [k, supplier?.[k] ?? ''])), payDays: supplier?.payDays?.toString() ?? '', msme: supplier?.msme ?? 'no', account: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const field = (k: string) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const { account, upiId, ifsc, ...rest } = f;
    const body = { ...rest, stateCode: f.gstin ? f.gstin.slice(0, 2) : f.stateCode, payDays: f.payDays.trim() ? Number(f.payDays) : null, ...(canPay ? { upiId, ifsc, ...(account ? { account } : {}) } : {}) };
    try { const r = await buy<{ id?: string }>(supplier ? `/suppliers/${supplier.id}` : '/suppliers', supplier ? 'PATCH' : 'POST', body); onDone(r.id ?? supplier!.id); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Card title={supplier ? t('Change supplier') : t('New supplier')}>
      <form className="flex flex-col gap-3" onSubmit={save}>
        <Message kind="error">{err}</Message>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t('Name')}><Input required minLength={2} maxLength={160} {...field('name')} /></Field>
          <Field label={t('Contact person')}><Input maxLength={120} {...field('contactName')} /></Field>
          <Field label={t('Mobile')}><Input type="tel" maxLength={20} {...field('mobile')} /></Field>
          <Field label={t('Email')}><Input type="email" maxLength={160} {...field('email')} /></Field>
          <Field label="GSTIN" hint={t('Without it their bills carry no GST.')}><Input className="uppercase" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>
          {!f.gstin && <Field label={t('State')}><Select {...field('stateCode')} options={[['', t('Same as ours')], ...Object.entries(GST_STATES)]} /></Field>}
          <Field label={t('Address')} className="sm:col-span-2"><Input maxLength={500} {...field('address')} /></Field>
          <Field label={t('Days to pay')} hint={t('Agreed with them. New bills are due after this many days.')}><Input inputMode="numeric" maxLength={3} value={f.payDays} onChange={(e) => setF({ ...f, payDays: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('Registered micro or small enterprise?')} hint={f.msme === 'no' ? undefined : t('By law they are paid within the agreed days, at most 45, and within 15 days if nothing is agreed in writing.')}><Select {...field('msme')} options={Object.entries(MSME_KINDS).map(([k, l]) => [k, t(l)])} /></Field>
          {f.msme !== 'no' && <Field label={t('Udyam number')}><Input className="uppercase" placeholder="UDYAM-MH-01-0000001" maxLength={19} {...field('udyam')} /></Field>}
          {canPay && <>
            <Field label="UPI ID"><Input maxLength={120} {...field('upiId')} /></Field>
            <Field label={t('Bank account number')} hint={supplier?.accountLast4 ? t('Saved: ends in {last}. Type a new one to change it.', { last: supplier.accountLast4 }) : t('Kept encrypted.')}><Input inputMode="numeric" autoComplete="off" maxLength={20} {...field('account')} /></Field>
            <Field label="IFSC"><Input className="uppercase" maxLength={11} {...field('ifsc')} /></Field>
          </>}
          <Field label={t('Note')} className="sm:col-span-2"><Input maxLength={1000} {...field('note')} /></Field>
        </div>
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button><Button variant="ghost" onClick={onClose}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}
