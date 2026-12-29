'use client';

import { useState } from 'react';
import { GST_RATES_BP } from '@ubos/shared';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Select } from '@/components/ui';
import { toPaise } from '@/lib/money';
import { t } from '@/lib/i18n';

/** Something that is not in the product list, typed in for this bill only. */
export function OtherItem({ registered, onAdd, onClose }: { registered: boolean; onAdd: (i: { name: string; unitPaise: number; gstBp: number }) => void; onClose: () => void }) {
  const [f, setF] = useState({ name: '', price: '', gst: '1800' });
  return (
    <Popup title={t('Other item')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); const unitPaise = toPaise(f.price) ?? 0; if (unitPaise > 0) onAdd({ name: f.name.trim(), unitPaise, gstBp: registered ? Number(f.gst) : 0 }); }}>
        <Field label={t('Name')}><Input autoFocus required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={registered ? t('Price with GST (₹)') : t('Price (₹)')}><Input required inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
        {registered && <Field label={t('GST')}><Select value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })} options={GST_RATES_BP.map((g) => [String(g), `${g / 100}%`])} /></Field>}
        <Button type="submit">{t('Add to the bill')}</Button>
      </form>
    </Popup>
  );
}
