'use client';

import { Field, Input, Select } from '@/components/ui';
import { periods, type Period } from '@/lib/books';
import { t } from '@/lib/i18n';

export function PeriodPicker({ value, onChange, today, startsOn }: { value: Period; onChange: (p: Period) => void; today: string; startsOn: string }) {
  const list = periods(today), now = list.find(([, , p]) => p.from === value.from && p.to === value.to)?.[0] ?? '';
  const set = (p: Period) => { if (p.from && p.to) onChange(p); };
  return (
    <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">
      <Field label={t('Period')}><Select value={now} onChange={(e) => { const p = list.find(([k]) => k === e.target.value); if (p) onChange(p[2]); }} options={[...(now ? [] : [['', t('Own dates')] as [string, string]]), ...list.filter(([, , p]) => p.to >= startsOn).map(([k, label]): [string, string] => [k, label])]} /></Field>
      <Field label={t('From the day')}><Input type="date" min={startsOn} max={value.to} value={value.from} onChange={(e) => set({ ...value, from: e.target.value })} /></Field>
      <Field label={t('To the day')}><Input type="date" min={value.from} max={today} value={value.to} onChange={(e) => set({ ...value, to: e.target.value })} /></Field>
    </div>
  );
}
