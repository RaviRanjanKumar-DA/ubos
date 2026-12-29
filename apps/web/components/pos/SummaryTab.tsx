'use client';

import { useState } from 'react';
import { POS_MODES, type PosMode } from '@ubos/shared';
import { Card, DataTable, Field, Input, Message, Stat, StatRow } from '@/components/ui';
import { istAt, istDay } from '@/lib/ist';
import { POS, rs } from '@/lib/pos';
import { useApi } from '@/lib/query';
import { t } from '@/lib/i18n';

interface Summary { bills: number; totalPaise: number; taken: Record<PosMode, number>; laterPaise: number; returns: number; returnedPaise: number; people: { name: string; bills: number; paise: number }[]; products: { name: string; qty: number; paise: number }[]; days: { day: string; bills: number; paise: number }[] }

/** What the counters sold: today, or any days up to a year. */
export function SummaryTab() {
  const today = istDay(new Date()), [from, setFrom] = useState(istDay(istAt(12, -6))), [to, setTo] = useState(today), ok = !!from && !!to && from <= to;
  const { data: d, error } = useApi<Summary>(ok ? `${POS}/summary?from=${from}&to=${to}` : null);
  const most = Math.max(1, ...(d?.days ?? []).map((x) => x.paise));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3"><Field label={t('From date')}><Input type="date" max={today} value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label={t('To date')}><Input type="date" max={today} value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
      <Message kind="error">{ok ? error?.message : t('The first day must be before the last one.')}</Message>
      {d && (
        <>
          <StatRow><Stat label={t('Sold in all')} value={rs(d.totalPaise)} note={t('Bills: {n}', { n: d.bills })} /><Stat label={t('Average bill')} value={rs(d.bills ? Math.round(d.totalPaise / d.bills) : 0)} /><Stat label={t('To be paid later')} value={rs(d.laterPaise)} /><Stat label={t('Goods back')} value={rs(d.returnedPaise)} note={t('Times: {n}', { n: d.returns })} /></StatRow>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
            <Card title={t('How it was paid')}><dl className="m-0 grid grid-cols-[1fr_auto] gap-y-1">{(Object.keys(POS_MODES) as PosMode[]).map((m) => <div key={m} className="contents"><dt>{t(POS_MODES[m])}</dt><dd className="m-0 text-right">{rs(d.taken[m])}</dd></div>)}</dl></Card>
            <Card title={t('Day by day')}>{d.days.length ? <ul className="m-0 max-h-64 list-none overflow-y-auto p-0">{d.days.map((x) => <li key={x.day} className="mb-1 grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-2 text-sm"><span>{new Date(`${x.day}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span><span className="h-3 rounded bg-brand" style={{ width: `${Math.max(2, (x.paise / most) * 100)}%` }} aria-hidden /><span>{rs(x.paise)}</span></li>)}</ul> : <p className="muted m-0 text-sm">{t('No sales in these days.')}</p>}</Card>
            <Card title={t('What sold most')}><DataTable rows={d.products} rowKey={(p) => p.name} empty={t('No sales in these days.')} columns={[{ key: 'n', label: t('Product'), render: (p) => p.name }, { key: 'q', label: t('Pieces sold'), align: 'right', render: (p) => p.qty }, { key: 'a', label: t('Amount'), align: 'right', render: (p) => rs(p.paise) }]} /></Card>
            <Card title={t('By cashier')}><DataTable rows={d.people} rowKey={(p) => p.name} empty={t('No sales in these days.')} columns={[{ key: 'n', label: t('Name'), render: (p) => p.name }, { key: 'b', label: t('Bills'), align: 'right', render: (p) => p.bills }, { key: 'a', label: t('Amount'), align: 'right', render: (p) => rs(p.paise) }]} /></Card>
          </div>
        </>
      )}
    </>
  );
}
