'use client';

import { useEffect, useState } from 'react';
import type { LotIn } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Empty, Input, Message, Tabs } from '@/components/ui';
import { dayText } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { cleanLots, FRESH_NAMES, FRESH_TONE, LOTS, saveLots, type LooseRow, type LotList } from '@/lib/lots';
import { useApi } from '@/lib/query';
import { LotCard } from './LotCard';
import { LotsInput } from './LotsInput';

type View = 'stock' | 'soon' | 'expired' | 'all';
const VIEWS: [View, string][] = [['stock', 'In stock'], ['soon', 'Ends soon'], ['expired', 'Expired'], ['all', 'Also used up']];

/** Every batch and serial number, what ends first on top, and the pieces nobody gave a number yet. */
export function LotsTab({ version, onChange }: { version: unknown; onChange: () => void }) {
  const [view, setView] = useState<View>('stock');
  const [q, setQ] = useState('');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState('');
  const [give, setGive] = useState<LooseRow | null>(null);
  const [lots, setLots] = useState<LotIn[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => { const v = new URLSearchParams(window.location.search).get('view') as View; if (VIEWS.some(([k]) => k === v)) setView(v); }, []);
  useEffect(() => { const w = setTimeout(() => setFind(q.trim()), 250); return () => clearTimeout(w); }, [q]);
  const { data: d, error, refetch } = useApi<LotList>(`${LOTS}?${new URLSearchParams({ view, q: find })}`, { deps: [version] });
  const done = () => { refetch(); onChange(); };
  const assign = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { await saveLots('/assign', { packageId: give!.packageId, locationId: give!.locationId, lots: cleanLots(lots) }); setGive(null); done(); } catch (x) { setErr(errorText(x)); } };
  if (!d) return <Message kind="error">{error?.message}</Message>;
  if (!d.products) return <Empty>{t('No product has batch or serial numbers yet. Choose it for a product in the Products tab.')}</Empty>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {open && <LotCard key={open} id={open} onClose={() => setOpen('')} onChange={done} />}
      {d.loose.length > 0 && (
        <Card title={t('Pieces without a number')}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">{d.loose.slice(0, 20).map((l) => (
            <li key={l.packageId + l.locationId} className="flex flex-wrap items-center justify-between gap-2"><span>{l.product} · {l.location}: <b>{l.qty}</b></span>{d.canManage && <Button size="sm" variant="outline" onClick={() => { setGive(l); setLots([]); setErr(''); }}>{t('Give numbers')}</Button>}</li>
          ))}</ul>
          {give && (
            <form key={give.packageId + give.locationId} className="mt-4 flex flex-col gap-3" onSubmit={assign}>
              <b>{give.product} · {give.location}</b>
              <LotsInput kind={give.lotKind} qty={give.qty} value={lots} onChange={setLots} />
              <Message kind="error">{err}</Message>
              <div className="flex gap-2"><Button type="submit" disabled={!cleanLots(lots).length}>{t('Save')}</Button><Button variant="ghost" onClick={() => setGive(null)}>{t('Go back')}</Button></div>
            </form>
          )}
        </Card>
      )}
      <Card title={t('Batches and serial numbers')} actions={<Input className="max-w-60" aria-label={t('Number or product')} placeholder={t('Number or product')} value={q} onChange={(e) => setQ(e.target.value)} />}>
        <Tabs value={view} onChange={setView} items={VIEWS.map(([k, n]) => [k, t(n)])} />
        <DataTable rows={d.rows} rowKey={(r) => r.id} empty={t('Nothing here.')} columns={[
          { key: 'code', label: t('Number'), render: (r) => <><button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary" onClick={() => setOpen(r.id)}>{r.code}</button><div className="text-xs text-muted-foreground">{r.product}</div></> },
          { key: 'state', label: t('Expires on'), render: (r) => r.expiresOn ? <>{dayText(r.expiresOn)}{r.state !== 'fresh' && <div><Badge tone={FRESH_TONE[r.state]}>{t(FRESH_NAMES[r.state])}</Badge></div>}</> : '—' },
          { key: 'qty', label: t('Pieces'), align: 'right', render: (r) => r.qty },
          { key: 'at', label: t('Where'), render: (r) => r.at.map((a) => (r.at.length > 1 ? `${a.location} ${a.qty}` : a.location)).join(', ') || '—' },
        ]} />
        {d.more && <p className="mb-0 text-xs text-muted-foreground">{t('Only the first 500 are shown. Search for the rest.')}</p>}
      </Card>
    </div>
  );
}
