'use client';

import { useState } from 'react';
import { readSerials, type LotIn, type LotKind } from '@ubos/shared';
import { Button, Field, Input } from '@/components/ui';
import { t } from '@/lib/i18n';

const empty = (qty: number): LotIn => ({ code: '', qty, mfgOn: null, expiresOn: null });

/** Numbers of goods that come in: batches with their dates, or one serial number per line (type, paste or scan). */
export function LotsInput({ kind, qty, value, onChange }: { kind: LotKind; qty: number; value: LotIn[]; onChange: (lots: LotIn[]) => void }) {
  const [text, setText] = useState('');
  const given = value.reduce((n, l) => n + (l.code.trim() ? l.qty : 0), 0);
  const note = <p className={`m-0 text-xs ${given > qty ? 'text-bad' : 'text-muted-foreground'}`}>{given > qty ? t('More numbers than pieces') : t('{n} of {all} pieces have a number. The rest can get one later.', { n: given, all: qty })}</p>;
  if (kind === 'none') return null;
  if (kind === 'serial') return (
    <div className="flex flex-col gap-1">
      <Field label={t('Serial numbers, one per line')}><textarea className="input" rows={Math.min(8, Math.max(3, qty))} value={text} onChange={(e) => { setText(e.target.value); onChange(readSerials(e.target.value).map((code) => ({ code, qty: 1 }))); }} /></Field>
      {note}
    </div>
  );
  const rows = value.length ? value : [empty(qty)], set = (n: number, change: Partial<LotIn>) => onChange(rows.map((r, i) => (i === n ? { ...r, ...change } : r)));
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r, n) => (
        <div key={n} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_6rem_9.5rem_9.5rem_auto]">
          <Field label={t('Batch number')}><Input maxLength={60} value={r.code} onChange={(e) => set(n, { code: e.target.value })} /></Field>
          <Field label={t('Pieces')}><Input type="number" min={1} value={r.qty || ''} onChange={(e) => set(n, { qty: Number(e.target.value) })} /></Field>
          <Field label={t('Made on')}><Input type="date" value={r.mfgOn ?? ''} onChange={(e) => set(n, { mfgOn: e.target.value || null })} /></Field>
          <Field label={t('Expires on')}><Input type="date" value={r.expiresOn ?? ''} onChange={(e) => set(n, { expiresOn: e.target.value || null })} /></Field>
          {rows.length > 1 && <Button size="sm" variant="ghost" onClick={() => onChange(rows.filter((_, i) => i !== n))}>{t('Remove')}</Button>}
        </div>
      ))}
      <div><Button size="sm" variant="ghost" onClick={() => onChange([...rows, empty(Math.max(1, qty - given))])}>{t('Another batch')}</Button></div>
      {note}
    </div>
  );
}
