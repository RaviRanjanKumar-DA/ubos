'use client';

import { useEffect, useState } from 'react';
import { GST_STATES, TRANSPORT, type TransportMode } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { EWAY, send, type EwayDetails, type EwayStart, type Stop } from '@/lib/tax-docs';

const states = () => Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([k, name]): [string, string] => [k, t(name)]);

function StopFields({ title, value, onChange }: { title: string; value: Stop; onChange: (v: Stop) => void }) {
  const set = (change: Partial<Stop>) => onChange({ ...value, ...change });
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
      <legend className="mb-2 p-0 font-semibold">{title}</legend>
      <Field label={t('Name')}><Input required maxLength={160} value={value.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label={t('Address')}><Input required minLength={3} maxLength={200} value={value.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      <Field label={t('Town or city')}><Input required minLength={3} maxLength={50} value={value.place} onChange={(e) => set({ place: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('PIN code')}><Input required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={value.pincode} onChange={(e) => set({ pincode: e.target.value })} /></Field>
        <Field label={t('State')}><Select value={value.stateCode} options={states()} onChange={(e) => set({ stateCode: e.target.value })} /></Field>
      </div>
    </fieldset>
  );
}

/** What the portal asks about the journey. Addresses come filled in from the bill and earlier ones. */
export function EwayForm({ invoiceId, onDone }: { invoiceId: string; onDone: (saved: boolean) => void }) {
  const start = useApi<EwayStart>(`${EWAY}/start?invoiceId=${invoiceId}`);
  const [d, setD] = useState<EwayDetails | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (start.data) setD(start.data.details); }, [start.data]);
  if (!d || !start.data) return start.error ? <Message kind="error">{start.error.message}</Message> : null;
  const s = start.data, set = (change: Partial<EwayDetails>) => setD({ ...d, ...change }), text = (k: 'vehicleNo' | 'transporterId' | 'transporterName' | 'transDocNo') => ({ value: d[k] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value || null }) });
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { await (s.id ? send(`${EWAY}/${s.id}`, { details: d }, 'PUT') : send(EWAY, { invoiceId, details: d })); onDone(true); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={t('E-way bill for {number}', { number: s.number })}>
      <form className="grid grid-cols-[minmax(0,1fr)] gap-4" onSubmit={save}>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
          <StopFields title={t('Goods leave from')} value={d.from} onChange={(from) => set({ from })} />
          <StopFields title={t('Goods go to')} value={d.to} onChange={(to) => set({ to })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('How')}><Select value={d.mode} options={Object.entries(TRANSPORT).map(([k, n]) => [k, t(n)])} onChange={(e) => set({ mode: e.target.value as TransportMode })} /></Field>
          <Field label={t('Distance in km')} hint={t('0: the portal works it out from the PIN codes.')}><Input type="number" min={0} max={4000} value={d.km} onChange={(e) => set({ km: Number(e.target.value) })} /></Field>
          <Field label={t('Vehicle number')} hint={t('Leave empty if the transporter fills it in.')}><Input maxLength={20} placeholder="MH12AB1234" {...text('vehicleNo')} /></Field>
          <Field label={t('Size of the load')}><Select value={d.oversized ? 'y' : 'n'} options={[['n', t('Normal')], ['y', t('Over-sized cargo')]]} onChange={(e) => set({ oversized: e.target.value === 'y' })} /></Field>
          <Field label={t('Transporter ID')} hint={t('GSTIN or TRANSIN of the transporter')}><Input maxLength={15} {...text('transporterId')} /></Field>
          <Field label={t('Transporter’s name')}><Input maxLength={100} {...text('transporterName')} /></Field>
          <Field label={d.mode === '1' ? t('LR number (optional)') : t('Receipt number (RR, airway bill, bill of lading)')}><Input required={d.mode !== '1'} maxLength={15} {...text('transDocNo')} /></Field>
          <Field label={t('Date of that paper')}><Input type="date" value={d.transDocDay ?? ''} onChange={(e) => set({ transDocDay: e.target.value || null })} /></Field>
        </div>
        <Message kind="error">{err}</Message>
        <div className="flex gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => onDone(false)}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}
