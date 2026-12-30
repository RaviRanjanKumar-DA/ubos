'use client';

import { useState } from 'react';
import type { LotKind } from '@ubos/shared';
import { Button, Card } from '@/components/ui';
import { t } from '@/lib/i18n';
import { BUY, buy, dayText } from '@/lib/purchases';
import { useApi } from '@/lib/query';
import { ArrivedForm } from './ArrivedForm';

interface Incoming { id: string; number: string; expectedOn: string | null; supplier: string; items: { id: string; description: string; qty: number; receivedQty: number; lotKind: LotKind }[] }

/** On the stock page: purchase orders on their way, for whoever takes the goods in. No prices. Nothing when purchases are not in the plan. */
export function IncomingGoods({ locations, onDone }: { locations: { id: string; name: string }[]; onDone: () => void }) {
  const { data, refetch } = useApi<Incoming[]>(`${BUY}/incoming`);
  const [open, setOpen] = useState('');
  if (!data?.length) return null;
  return (
    <Card title={t('On its way from suppliers')} className="mb-4">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {data.map((o) => (
          <li key={o.id}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span><b>{o.number}</b> · {o.supplier}{o.expectedOn && ` · ${dayText(o.expectedOn)}`}</span><Button size="sm" variant="outline" onClick={() => setOpen(open === o.id ? '' : o.id)}>{t('It arrived')}</Button></div>
            {open === o.id && <ArrivedForm items={o.items} locations={locations} send={(body) => buy(`/incoming/${o.id}`, 'POST', body)} onDone={() => { setOpen(''); refetch(); onDone(); }} />}
          </li>
        ))}
      </ul>
    </Card>
  );
}
