'use client';

import { useState } from 'react';
import { readSignedQr } from '@ubos/shared';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { EINV, send, type WaitingDoc } from '@/lib/tax-docs';

/** For a bill that was registered on the portal by hand. */
export function IrnForm({ doc, onDone }: { doc: WaitingDoc; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState({ irn: '', ackNo: '', ackAt: '', signedQr: '' });
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { await send(`${EINV}/typed`, { type: doc.type, id: doc.id, irn: f.irn, ackNo: f.ackNo || null, ackAt: f.ackAt || null, signedQr: f.signedQr || null }); onDone(true); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={t('E-invoice number of {number}', { number: doc.number })}>
      <Message kind="error">{err}</Message>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
        <Field label="IRN" hint={t('64 letters and digits')}><Input autoFocus required maxLength={64} value={f.irn} onChange={(e) => setF({ ...f, irn: e.target.value.trim() })} /></Field>
        <Field label={t('Ack. no.')}><Input inputMode="numeric" maxLength={20} value={f.ackNo} onChange={(e) => setF({ ...f, ackNo: e.target.value.trim() })} /></Field>
        <Field label={t('Text of the QR code (optional)')} hint={t('Without it the printed bill has no QR code, which the law asks for.')}><Input maxLength={6000} value={f.signedQr} onChange={(e) => { const signedQr = e.target.value.trim(), irn = readSignedQr(signedQr)?.irn; setF({ ...f, signedQr, irn: f.irn || irn || '' }); }} /></Field>
        <Field label={t('Ack. date')}><Input maxLength={30} placeholder="2026-12-24 10:30:00" value={f.ackAt} onChange={(e) => setF({ ...f, ackAt: e.target.value })} /></Field>
        <div className="flex gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => onDone(false)}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}
