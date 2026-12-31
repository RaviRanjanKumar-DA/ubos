'use client';

import { Input, Select } from '@/components/ui';
import { t } from '@/lib/i18n';

/** Chooses what goes into one blank: a detail of the person, or the same words for everybody. */
export function FillPicker({ value, onChange, choices, label }: { value: string; onChange: (v: string) => void; choices: [string, string][]; label: string }) {
  const fixed = value.startsWith('text:');
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] gap-2 ${fixed ? 'sm:grid-cols-2' : ''}`}>
      <Select aria-label={label} value={fixed ? 'text:' : value} onChange={(e) => onChange(e.target.value)} options={[['', t('Choose…')], ...choices.map(([k, l]) => [k, t(l)] as [string, string]), ['text:', t('The same words for everybody')]]} />
      {fixed && <Input aria-label={t('Words for: {blank}', { blank: label })} maxLength={200} value={value.slice(5)} placeholder={t('Write the words')} onChange={(e) => onChange(`text:${e.target.value}`)} />}
    </div>
  );
}
