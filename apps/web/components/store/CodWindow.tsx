'use client';

import { useState, type FormEvent } from 'react';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { priceInr } from '@/lib/money';
import { STORE, type StoreRow } from '@/lib/store';

/** The courier's payout, or cash from the delivery boy, booked on many bills at once. */
export function CodWindow({ rows, onClose, onDone }: { rows: StoreRow[]; onClose: () => void; onDone: (text: string) => void }) {
  const [mode, setMode] = useState('bank'), [reference, setReference] = useState(''), [day, setDay] = useState(istDay(new Date())), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await api<{ done: number; totalPaise: number; problems: string[] }>(`${STORE}/cod`, { method: 'POST', body: { ids: rows.map((x) => x.id), mode, reference, receivedAt: `${day}T06:30:00Z` } });
      onDone([t('Booked {amount} on {n} orders.', { amount: priceInr(r.totalPaise), n: r.done }), ...r.problems].join(' '));
    } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Popup title={t('Money received')} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={save}>
        <p className="m-0">{t('{n} orders', { n: rows.length })}: <b>{priceInr(rows.reduce((n, r) => n + r.duePaise, 0))}</b></p>
        <Field label={t('How did the money come?')}><Select value={mode} onChange={(e) => setMode(e.target.value)} options={[['bank', t('Bank transfer')], ['cash', t('Cash')], ['upi', 'UPI']]} /></Field>
        <Field label={t('Reference')} hint={t('e.g. the UTR of the courier’s payment')}><Input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        <Field label={t('Received on')}><Input type="date" required max={istDay(new Date())} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Message kind="error">{err}</Message>
        <Button type="submit" className="self-start" disabled={busy}>{t('Book the money')}</Button>
      </form>
    </Popup>
  );
}
