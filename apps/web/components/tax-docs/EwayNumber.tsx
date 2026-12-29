'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { EWAY, send, type EwayRow } from '@/lib/tax-docs';

/** The 12-digit number from the portal with its last day; also used when the portal extended it. */
export function EwayNumber({ row, today, onDone }: { row: EwayRow; today: string; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState({ number: row.number ?? '', madeOn: row.madeOn ?? today, validTo: row.validTo ?? row.suggestTo ?? '' });
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { await send(`${EWAY}/${row.id}/number`, { ...f, validTo: f.validTo || null }); onDone(true); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={t('E-way bill for {number}', { number: row.invoice })}>
      <Message kind="error">{err}</Message>
      <form className="grid items-end gap-3 sm:grid-cols-4" onSubmit={save}>
        <Field label={t('E-way bill number')}><Input autoFocus required inputMode="numeric" maxLength={16} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <Field label={t('Made on')}><Input required type="date" max={today} value={f.madeOn} onChange={(e) => setF({ ...f, madeOn: e.target.value })} /></Field>
        <Field label={t('Valid until')} hint={!row.validTo && row.suggestTo ? t('Worked out from the distance. Compare it with the portal.') : undefined}><Input type="date" min={f.madeOn} value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} /></Field>
        <div className="flex gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => onDone(false)}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}
