'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';
import { buy, PAY_MODES, today } from '@/lib/purchases';

/** Money given to a supplier (or got back from them), for one bill or for the oldest ones first. */
export function PayForm({ supplier, bill, duePaise, advancePaise = 0, onDone, onClose }: { supplier: { id: string; name: string }; bill?: { id: string; number: string }; duePaise: number; advancePaise?: number; onDone: () => void; onClose: () => void }) {
  const [f, setF] = useState({ kind: 'paid', amount: duePaise > 0 ? String(duePaise / 100) : '', tds: '', mode: 'bank', reference: '', paidOn: today() });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const back = f.kind === 'refund', amount = toPaise(f.amount) ?? 0, tds = back ? 0 : toPaise(f.tds) ?? 0;
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  // Income tax kept back comes out of what is paid, not on top of it.
  const setTds = (v: string) => setF({ ...f, tds: v, amount: amount + tds === duePaise ? String(Math.max(0, duePaise - (toPaise(v) ?? 0)) / 100) : f.amount });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await buy(`/suppliers/${supplier.id}/payments`, 'POST', { kind: f.kind, billId: bill?.id ?? null, amountPaise: amount, tdsPaise: tds, mode: f.mode, reference: f.reference || null, paidOn: f.paidOn }); onDone(); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Card title={bill ? t('Pay bill {number} of {name}', { number: bill.number, name: supplier.name }) : t('Money with {name}', { name: supplier.name })}>
      <form className="flex flex-col gap-3" onSubmit={save}>
        <Message kind="error">{err}</Message>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {!bill && advancePaise > 0 && <Field label={t('What happened')}><Select {...field('kind')} options={[['paid', t('We paid them')], ['refund', t('They paid us back')]]} /></Field>}
          <Field label={t('Amount ₹')} hint={!back && !bill && amount + tds > duePaise ? t('{amount} will stay with them as an advance.', { amount: inr(amount + tds - duePaise, 2) }) : undefined}><Input required inputMode="decimal" {...field('amount')} /></Field>
          {!back && <Field label={t('TDS kept back ₹ (optional)')} hint={t('Counts as paid.')}><Input inputMode="decimal" value={f.tds} onChange={(e) => setTds(e.target.value)} /></Field>}
          <Field label={t('Paid by')}><Select {...field('mode')} options={PAY_MODES.map(([k, l]) => [k, t(l)])} /></Field>
          <Field label={t('Date')}><Input required type="date" max={today()} {...field('paidOn')} /></Field>
          <Field label={t('Reference (optional)')}><Input maxLength={80} {...field('reference')} /></Field>
        </div>
        <p className="m-0 text-xs text-muted-foreground">{t('UBOS only notes the payment. Send the money from your bank or UPI app.')}</p>
        <div className="flex gap-2"><Button type="submit" disabled={busy || amount <= 0}>{busy ? t('Saving…') : t('Save')}</Button><Button variant="ghost" onClick={onClose}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}
