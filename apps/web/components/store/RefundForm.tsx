'use client';

import { useState, type FormEvent } from 'react';
import { Button, Field, Input, Select } from '@/components/ui';
import { t } from '@/lib/i18n';
import type { StoreOne } from '@/lib/store';

/** Money back: through Razorpay, or already given by hand. */
export function RefundForm({ o, online, busy, onSend, onClose }: { o: StoreOne; online: boolean; busy: boolean; onSend: (b: unknown) => void; onClose: () => void }) {
  const auto = online && !!o.paymentRef, [mode, setMode] = useState(auto ? 'razorpay' : 'upi'), [reference, setReference] = useState('');
  return (
    <form className="mt-3 flex flex-col gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); onSend({ mode, reference: mode === 'razorpay' ? null : reference, amountPaise: o.owedPaise }); }}>
      <Field label={t('How?')}><Select value={mode} onChange={(e) => setMode(e.target.value)} options={[...(auto ? [['razorpay', t('Razorpay pays it back now')] as [string, string]] : []), ['upi', t('I have paid it by UPI')], ['bank', t('I have paid it by bank transfer')], ['cash', t('I have given it in cash')]]} /></Field>
      {mode === 'razorpay' ? <p className="m-0 text-sm text-muted-foreground">{t('It goes to the card, account or UPI the customer paid with, usually within 5 to 7 working days.')}</p> : <Field label={t('Reference')}><Input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
      <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy}>{t('Pay back')}</Button><Button size="sm" variant="ghost" onClick={onClose}>{t('Back')}</Button></div>
    </form>
  );
}
