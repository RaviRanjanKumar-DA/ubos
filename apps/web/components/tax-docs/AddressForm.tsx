'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { EINV, send } from '@/lib/tax-docs';

/** The address of one GSTIN the way the portals want it. Asked once, used for every later bill. */
export function AddressForm({ gstin, start, onDone }: { gstin: string; start: { address: string; place: string; pincode: string }; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState(start);
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { await send(`${EINV}/addresses`, { gstin, ...f }, 'PUT'); onDone(true); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={t('Address of {gstin}', { gstin })}>
      <Message kind="error">{err}</Message>
      <form className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_8rem_auto]" onSubmit={save}>
        <Field label={t('Address')}><Input autoFocus required minLength={3} maxLength={200} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label={t('Town or city')}><Input required minLength={3} maxLength={50} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} /></Field>
        <Field label={t('PIN code')}><Input required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value })} /></Field>
        <div className="flex gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => onDone(false)}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}
