'use client';

import { useState, type FormEvent } from 'react';
import { RETURN_REASONS } from '@ubos/shared';
import { Button, Field, Input, Select } from '@/components/ui';
import { t } from '@/lib/i18n';
import type { StoreOne } from '@/lib/store';

/** A return the customer asked for by phone or in the shop. */
export function ReturnNote({ o, busy, onSend, onClose }: { o: StoreOne; busy: boolean; onSend: (b: unknown) => void; onClose: () => void }) {
  const [qty, setQty] = useState<Record<number, number>>({}), [reason, setReason] = useState('damaged'), [note, setNote] = useState('');
  const items = Object.entries(qty).filter(([, n]) => n > 0).map(([line, n]) => ({ line: Number(line), qty: n }));
  return (
    <form className="flex flex-col gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); onSend({ reason, note, items }); }}>
      <b>{t('Note a return')}</b>
      {o.lines.map((l, i) => l.canComeBack > 0 && <label key={i} className="flex items-center justify-between gap-3 text-sm"><span>{l.name}</span><Input className="w-20" type="number" min={0} max={l.canComeBack} value={qty[i] ?? 0} onChange={(e) => setQty({ ...qty, [i]: Math.max(0, Math.min(l.canComeBack, Math.floor(Number(e.target.value)) || 0)) })} /></label>)}
      <Field label={t('What is the reason?')}><Select value={reason} onChange={(e) => setReason(e.target.value)} options={Object.entries(RETURN_REASONS).map(([k, v]) => [k, t(v)])} /></Field>
      <Field label={t('Note')}><Input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy || !items.length}>{t('Note it')}</Button><Button size="sm" variant="ghost" onClick={onClose}>{t('Back')}</Button></div>
    </form>
  );
}
