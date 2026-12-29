'use client';

import { useState } from 'react';
import { Popup } from '@/components/files/Popup';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { POS, rs, when, type ShiftReport } from '@/lib/pos';
import { useApi } from '@/lib/query';
import { t } from '@/lib/i18n';
import { usePrint } from './print';
import { ShiftNumbers, ShiftSheet } from './ShiftNumbers';

/** Shifts with what was in the drawer and what should have been. */
export function ShiftsTab() {
  const { data, error } = useApi<ShiftReport[]>(`${POS}/shifts`), [open, setOpen] = useState<ShiftReport | null>(null), { print, area } = usePrint();
  const gap = (r: ShiftReport) => (r.countedPaise === null ? null : r.countedPaise - r.drawerPaise);
  return (
    <>
      <Message kind="error">{error?.message}</Message>
      <Card>
        <DataTable rows={data ?? (error ? [] : null)} rowKey={(r) => r.id} empty={t('No shift yet.')} columns={[
          { key: 'o', label: t('Opened'), render: (r) => <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-brand [font-family:inherit]" onClick={() => setOpen(r)}>{when(r.openedAt)}</button> },
          { key: 'c', label: t('Counter'), render: (r) => <>{r.counter.name}<br /><span className="muted text-xs">{r.openedBy}</span></> },
          { key: 's', label: t('Status now'), render: (r) => (r.status === 'open' ? <Badge tone="ok">{t('Open now')}</Badge> : <Badge tone="grey">{t('Closed')}</Badge>) },
          { key: 'b', label: t('Bills'), align: 'right', render: (r) => r.bills }, { key: 'a', label: t('Sold for'), align: 'right', render: (r) => rs(r.billedPaise) }, { key: 'd', label: t('In the drawer'), align: 'right', render: (r) => rs(r.drawerPaise) },
          { key: 'g', label: t('Difference'), align: 'right', render: (r) => { const g = gap(r); return g === null ? '' : g === 0 ? <Badge tone="ok">{t('Right')}</Badge> : <Badge tone={g < 0 ? 'bad' : 'warn'}>{g > 0 ? '+' : '−'}{rs(Math.abs(g))}</Badge>; } },
        ]} />
      </Card>
      {open && <Popup title={`${open.counter.name}, ${when(open.openedAt)}`} onClose={() => setOpen(null)}><ShiftNumbers r={open} />{open.moves.map((m) => <p key={m.id} className="my-1 text-sm">{m.kind === 'in' ? '+' : '−'}{rs(m.amountPaise)} · {m.reason} <span className="muted">{when(m.at)}</span></p>)}{open.note && <p className="text-sm">{open.note}</p>}<div className="mt-4"><Button variant="outline" onClick={() => print(<ShiftSheet r={open} />, open.counter.paper)}>{t('Print')}</Button></div></Popup>}
      {area}
    </>
  );
}
