'use client';

import { useState } from 'react';
import { BUSINESS_ENTITIES, GST_SCHEMES, GST_STATES, SUPPLY_KINDS, type BusinessProfileInput } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { biz, EMPTY_PROFILE } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

type Flag = 'interstate' | 'marketplace' | 'premises' | 'food' | 'importExport' | 'deductsTds' | 'taxAudit';
const FLAGS: [Flag, string][] = [
  ['premises', 'I have a shop, office or godown'], ['interstate', 'I sell to other states'], ['marketplace', 'I sell on Amazon, Flipkart or similar'],
  ['food', 'It is a food business'], ['importExport', 'I import or export'], ['deductsTds', 'I deduct TDS (salary, rent, contractors)'], ['taxAudit', 'My accounts need a tax audit'],
];
const options = (o: Record<string, string>): [string, string][] => Object.entries(o).map(([k, v]) => [k, t(v)]);
const STATES = Object.entries(GST_STATES).filter(([k]) => k !== '97').sort((a, b) => a[1].localeCompare(b[1]));

/** A few plain questions; the registrations and filing dates follow from the answers. */
export function ProfileForm({ initial, onSaved, onClose }: { initial: BusinessProfileInput | null; onSaved: () => void; onClose?: () => void }) {
  const [f, setF] = useState<BusinessProfileInput>(initial ?? EMPTY_PROFILE);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof BusinessProfileInput>(k: K, v: BusinessProfileInput[K]) => setF({ ...f, [k]: v });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await biz('/profile', 'PUT', f); onSaved(); } catch (x) { setErr(errorText(x)); } finally { setBusy(false); }
  };
  return (
    <Card title={t('About your business')}>
      <form onSubmit={save} className="grid gap-4">
        <Message kind="error">{err}</Message>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label={t('Kind of business')}><Select value={f.entity} onChange={(e) => set('entity', e.target.value as BusinessProfileInput['entity'])} options={options(BUSINESS_ENTITIES)} /></Field>
          <Field label={t('State')}><Select required value={f.stateCode} onChange={(e) => set('stateCode', e.target.value)} options={[['', t('Choose…')], ...STATES]} /></Field>
          <Field label={t('What you sell')}><Select value={f.supply} onChange={(e) => set('supply', e.target.value as BusinessProfileInput['supply'])} options={options(SUPPLY_KINDS)} /></Field>
          <Field label={t('Yearly turnover (₹ lakh)')} hint={t('A guess is fine for a new business.')}><Input required type="number" min={0} step={1} value={f.turnoverLakh} onChange={(e) => set('turnoverLakh', Math.round(Number(e.target.value)))} /></Field>
          <Field label={t('Number of employees')}><Input required type="number" min={0} step={1} value={f.employees} onChange={(e) => set('employees', Math.round(Number(e.target.value)))} /></Field>
          <Field label={t('Started on')} hint={t('Leave empty if it has been running for years.')}><Input type="date" value={f.startedOn ?? ''} onChange={(e) => set('startedOn', e.target.value || null)} /></Field>
          <Field label={t('GST today')}><Select value={f.gstScheme} onChange={(e) => set('gstScheme', e.target.value as BusinessProfileInput['gstScheme'])} options={options(GST_SCHEMES)} /></Field>
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {FLAGS.map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f[k]} onChange={(e) => set(k, e.target.checked)} />{t(label)}</label>
          ))}
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>{initial ? t('Save') : t('Make my list')}</Button>
          {onClose && <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>}
        </div>
      </form>
    </Card>
  );
}
