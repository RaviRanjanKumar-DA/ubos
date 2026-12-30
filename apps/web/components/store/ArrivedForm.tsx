'use client';

import { useState, type FormEvent } from 'react';
import { Button, Input } from '@/components/ui';
import { t } from '@/lib/i18n';
import type { StoreOne, StoreReturnRow } from '@/lib/store';

/** What really came back, and whether it can be sold again. Makes the credit note. */
export function ArrivedForm({ o, r, busy, onSend, onClose }: { o: StoreOne; r: StoreReturnRow; busy: boolean; onSend: (b: unknown) => void; onClose: () => void }) {
  const [rows, setRows] = useState(r.items.map((x) => ({ ...x, most: x.qty, toStock: r.reason !== 'damaged' }))), [withDelivery, setWith] = useState(false);
  const set = (i: number, x: Partial<(typeof rows)[number]>) => setRows(rows.map((y, j) => (j === i ? { ...y, ...x } : y)));
  return (
    <form className="mt-3 flex flex-col gap-3 text-sm" onSubmit={(e: FormEvent) => { e.preventDefault(); onSend({ items: rows.filter((x) => x.qty > 0).map(({ line, qty, toStock }) => ({ line, qty, toStock })), withDelivery }); }}>
      {rows.map((x, i) => (
        <div key={x.line} className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1 basis-40">{o.lines[x.line]?.name}</span>
          <Input className="w-20" type="number" min={0} max={x.most} aria-label={t('How many came back')} value={x.qty} onChange={(e) => set(i, { qty: Math.max(0, Math.min(x.most, Math.floor(Number(e.target.value)) || 0)) })} />
          <label className="flex items-center gap-2"><input type="checkbox" checked={x.toStock} onChange={(e) => set(i, { toStock: e.target.checked })} />{t('Can be sold again')}</label>
        </div>
      ))}
      {o.shipPaise + o.codPaise > 0 && <label className="flex items-center gap-2"><input type="checkbox" checked={withDelivery} onChange={(e) => setWith(e.target.checked)} />{t('Give back what delivery cost, too')}</label>}
      <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy || !rows.some((x) => x.qty > 0)}>{t('Note it')}</Button><Button size="sm" variant="ghost" onClick={onClose}>{t('Back')}</Button></div>
    </form>
  );
}
