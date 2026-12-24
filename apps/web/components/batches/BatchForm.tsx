'use client';

import { useState } from 'react';
import { FEE_KINDS, WEEKDAYS, type FeeKind } from '@ubos/shared';
import { api } from '@/lib/api';
import type { Batch, Choice } from '@/lib/batches';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';
import { Button, Field, Input, Message, Select } from '@/components/ui';

/** Makes a batch (with a course to choose) or changes one. */
export function BatchForm({ batch: b, courses, teachers, today, canBill, onSaved, onCancel }: { batch?: Batch; courses?: Choice[]; teachers: Choice[]; today: string; canBill?: boolean; onSaved: (id: string) => void; onCancel?: () => void }) {
  const [f, setF] = useState({
    packageId: courses?.[0]?.id ?? '', name: b?.name ?? '', teacherId: b?.teacherId ?? '', days: b?.days ?? [1, 2, 3, 4, 5], startTime: b?.startTime ?? '', endTime: b?.endTime ?? '', room: b?.room ?? '', startsOn: b?.startsOn ?? today, endsOn: b?.endsOn ?? '',
    capacity: b?.capacity ? String(b.capacity) : '', feeKind: (b?.feeKind ?? 'none') as FeeKind, fee: b?.feePaise ? String(b.feePaise / 100) : '', feeDay: String(b?.feeDay ?? 5), autoBill: b?.autoBill ?? false,
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (v: Partial<typeof f>) => setF({ ...f, ...v });
  const paise = toPaise(f.fee) ?? 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    const body = {
      name: f.name, teacherId: f.teacherId || null, days: f.days, startTime: f.startTime || null, endTime: f.endTime || null, room: f.room.trim() || null, startsOn: f.startsOn, endsOn: f.endsOn || null, capacity: f.capacity ? Number(f.capacity) : null,
      feeKind: f.feeKind, feePaise: f.feeKind === 'none' ? 0 : paise, feeDay: Number(f.feeDay), autoBill: f.feeKind === 'monthly' && f.autoBill, ...(b ? {} : { packageId: f.packageId }),
    };
    try { const r = await api<{ id?: string }>(b ? `/api/v1/batches/${b.id}` : '/api/v1/batches', { method: b ? 'PATCH' : 'POST', body }); onSaved(r.id ?? b!.id); }
    catch (x) { setErr(t(errorText(x))); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <Message kind="error">{err}</Message>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t('Name of the batch')}><Input required minLength={2} maxLength={80} placeholder={t('Morning batch')} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        {courses && <Field label={t('Course')}><Select value={f.packageId} options={courses.map((c) => [c.id, c.name])} onChange={(e) => set({ packageId: e.target.value })} /></Field>}
        <Field label={t('Teacher')} hint={t('The teacher can take attendance if their role may check people in at events.')}><Select value={f.teacherId} options={[['', t('No teacher yet')], ...teachers.map((c): [string, string] => [c.id, c.name])]} onChange={(e) => set({ teacherId: e.target.value })} /></Field>
        <Field label={t('Room or link')}><Input maxLength={80} value={f.room} onChange={(e) => set({ room: e.target.value })} /></Field>
      </div>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm font-medium">{t('Class days')}</legend>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((d, i) => <Button key={d} size="sm" variant={f.days.includes(i) ? 'primary' : 'outline'} aria-pressed={f.days.includes(i)} onClick={() => set({ days: f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i] })}>{t(d)}</Button>)}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Field label={t('Starts at')}><Input type="time" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></Field>
        <Field label={t('Ends at')}><Input type="time" value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} /></Field>
        <Field label={t('First day')}><Input type="date" required value={f.startsOn} onChange={(e) => set({ startsOn: e.target.value })} /></Field>
        <Field label={t('Last day')}><Input type="date" min={f.startsOn} value={f.endsOn} onChange={(e) => set({ endsOn: e.target.value })} /></Field>
        <Field label={t('Seats')}><Input type="number" min={1} max={500} placeholder={t('No limit')} value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} /></Field>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label={t('Fee')}><Select value={f.feeKind} options={Object.entries(FEE_KINDS).map(([k, l]) => [k, t(l)])} onChange={(e) => set({ feeKind: e.target.value as FeeKind })} /></Field>
        {f.feeKind !== 'none' && <Field label={t('Amount in ₹, before GST')} hint={b && b.gstRate > 0 && paise > 0 ? t('With {rate}% GST: {amount}', { rate: b.gstRate, amount: inr(Math.round(paise * (1 + b.gstRate / 100))) }) : t('GST is added at the rate of the course, if you have a GSTIN.')}><Input type="number" required min={1} step="0.01" value={f.fee} onChange={(e) => set({ fee: e.target.value })} /></Field>}
        {f.feeKind === 'monthly' && <Field label={t('Due on this day of the month')}><Input type="number" required min={1} max={28} value={f.feeDay} onChange={(e) => set({ feeDay: e.target.value })} /></Field>}
      </div>
      {b && f.feeKind === 'monthly' && (canBill || f.autoBill) && (
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.autoBill} onChange={(e) => set({ autoBill: e.target.checked })} /><span>{t('Make every month’s bills by itself')}<span className="block text-xs text-muted-foreground">{t('On the 1st, each student gets a GST bill for the whole month, made in your name. Someone who joins later is billed for that month too.')}</span></span></label>)}
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button>{onCancel && <Button variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>}</div>
    </form>
  );
}
