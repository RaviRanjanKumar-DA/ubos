'use client';

import { useState } from 'react';
import { Button, Field, Message, Select } from '@/components/ui';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import type { SupplierRow } from '@/lib/purchases';
import { SupplierForm } from './SupplierForm';

/** Choose a supplier, or add one without leaving the bill. */
export function SupplierPicker({ rows, value, canPay, onPick, onAdded }: { rows: SupplierRow[]; value: string; canPay: boolean; onPick: (id: string) => void; onAdded: (id: string) => void }) {
  const [adding, setAdding] = useState(false);
  const s = rows.find((r) => r.id === value);
  if (adding) return <SupplierForm canPay={canPay} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); onAdded(id); }} />;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <Field label={t('Supplier')} className="min-w-0 flex-1"><Select required value={value} options={[['', t('Choose…')], ...rows.map((r): [string, string] => [r.id, r.name])]} onChange={(e) => onPick(e.target.value)} /></Field>
        <Button variant="outline" onClick={() => setAdding(true)}>{t('New')}</Button>
      </div>
      {s && !s.gstin && <p className="m-0 text-xs text-muted-foreground">{t('No GSTIN is saved for them, so GST is 0%.')}</p>}
      {!!s?.advancePaise && <Message>{t('They hold {amount} of yours. It pays this bill first.', { amount: inr(s.advancePaise, 2) })}</Message>}
    </div>
  );
}
