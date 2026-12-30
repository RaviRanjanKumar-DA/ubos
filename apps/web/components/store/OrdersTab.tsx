'use client';

import { useState } from 'react';
import { STORE_STATES } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { Badge, Button, Card, DataTable, Input, Message } from '@/components/ui';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { priceInr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { STORE, type StoreHome, type StoreRow, type StoreView } from '@/lib/store';
import { CodWindow } from './CodWindow';
import { OrderWindow } from './OrderWindow';

const VIEWS: [StoreView, string][] = [['todo', 'To send'], ['sent', 'On the way'], ['delivered', 'Delivered'], ['cod', 'Cash on delivery open'], ['returns', 'Returns'], ['refund', 'To pay back'], ['left', 'Left without paying'], ['all', 'All']];

export function OrdersTab({ home, first, reload }: { home: StoreHome; first: string | null; reload: () => void }) {
  const { version } = useShell(), [view, setView] = useState<StoreView>('todo'), [q, setQ] = useState(''), [open, setOpen] = useState(first), [ids, setIds] = useState<string[]>([]), [cod, setCod] = useState(false), [note, setNote] = useState('');
  const { data: rows, error, refetch } = useApi<StoreRow[]>(`${STORE}/orders?view=${view}&q=${encodeURIComponent(q.trim())}`, { deps: [version] });
  const changed = () => { refetch(); reload(); }, counts: Partial<Record<StoreView, number>> = home.counts, picking = view === 'cod' && home.canManage, chosen = (rows ?? []).filter((r) => ids.includes(r.id));
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {VIEWS.map(([k, label]) => <Button key={k} size="sm" variant={view === k ? 'primary' : 'outline'} aria-pressed={view === k} onClick={() => { setView(k); setIds([]); setNote(''); }}>{t(label)}{counts[k] ? ` (${counts[k]})` : ''}</Button>)}
        <Input className="w-full sm:ml-auto sm:w-64" type="search" value={q} placeholder={t('Name, mobile, order or bill')} aria-label={t('Search')} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Message kind="notice">{note}</Message>
      <Message kind="error">{error?.message}</Message>
      {picking && !!rows?.length && <p className="mb-3 flex flex-wrap items-center gap-3 text-sm"><Button size="sm" disabled={!chosen.length} onClick={() => setCod(true)}>{t('Money received')}{chosen.length ? `: ${priceInr(chosen.reduce((n, r) => n + r.duePaise, 0))}` : ''}</Button><Button size="sm" variant="ghost" onClick={() => setIds(chosen.length === rows.length ? [] : rows.map((r) => r.id))}>{chosen.length === rows.length ? t('Choose none') : t('Choose all')}</Button><span className="text-muted-foreground">{t('Choose the orders the courier has paid you for.')}</span></p>}
      <Card>
        <DataTable rows={rows ?? (error ? [] : null)} rowKey={(r) => r.id} empty={t('No orders here.')} columns={[
          ...(picking ? [{ key: 'pick', label: '', render: (r: StoreRow) => <input type="checkbox" aria-label={r.number ?? r.name} checked={ids.includes(r.id)} onChange={() => setIds(ids.includes(r.id) ? ids.filter((x) => x !== r.id) : [...ids, r.id])} /> }] : []),
          { key: 'order', label: t('Order'), render: (r) => <><button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-primary underline [font-family:inherit]" onClick={() => setOpen(r.id)}>{r.number ?? t('Open')}</button><span className="block text-xs text-muted-foreground">{istWhen(r.createdAt)}</span></> },
          { key: 'who', label: t('Customer'), render: (r) => <>{r.name}<span className="block text-xs text-muted-foreground">{[r.mobile, r.way === 'pickup' ? t('Collects it') : r.city].filter(Boolean).join(' · ')}</span></> },
          { key: 'what', label: t('Goods'), render: (r) => <span className="line-clamp-2 max-w-xs">{r.what}</span> },
          { key: 'total', label: t('Amount'), align: 'right', render: (r) => <>{priceInr(r.totalPaise)}<span className="block text-xs text-muted-foreground">{r.pay === 'cod' ? t('Cash on delivery') : t('Online')}</span></> },
          { key: 'state', label: t('Status'), render: (r) => <span className="flex flex-wrap gap-1"><Badge tone={STORE_STATES[r.state].tone}>{t(STORE_STATES[r.state].label)}</Badge>{r.problem && <Badge tone="bad">{t('Look at it')}</Badge>}{r.asked && <Badge tone="warn">{t('Return asked')}</Badge>}{r.owedPaise > 0 && <Badge tone="bad">{t('Pay back {amount}', { amount: priceInr(r.owedPaise) })}</Badge>}</span> },
        ]} />
      </Card>
      {open && <OrderWindow id={open} home={home} onClose={() => setOpen(null)} onChanged={changed} />}
      {cod && <CodWindow rows={chosen} onClose={() => setCod(false)} onDone={(text) => { setCod(false); setIds([]); setNote(text); changed(); }} />}
    </>
  );
}
