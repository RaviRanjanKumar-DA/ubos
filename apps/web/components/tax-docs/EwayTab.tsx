'use client';

import { useState } from 'react';
import Link from 'next/link';
import { askText } from '@/components/Dialogs';
import { EwayForm } from '@/components/tax-docs/EwayForm';
import { EwayNumber } from '@/components/tax-docs/EwayNumber';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { dayText } from '@/lib/business';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { EWAY, send, type EwayList, type EwayRow } from '@/lib/tax-docs';

const PORTAL = 'https://ewaybillgst.gov.in';

/** Papers for goods on the road: which bills need them, the file for the portal, the number and its last day. */
export function EwayTab({ version }: { version: unknown }) {
  const list = useApi<EwayList>(EWAY, { deps: [version] });
  const [form, setForm] = useState('');
  const [numbering, setNumbering] = useState<EwayRow | null>(null);
  const [err, setErr] = useState('');
  const d = list.data;
  if (!d) return <Message kind="error">{list.error?.message}</Message>;
  const ready = d.rows.filter((r) => r.status === 'ready');
  const run = async (job: () => Promise<unknown>) => { setErr(''); try { await job(); list.refetch(); } catch (x) { setErr(errorText(x)); } };
  const file = (rows: EwayRow[]) => run(() => downloadFile(`${EWAY}/file.json?ids=${rows.slice(0, 100).map((r) => r.id).join(',')}`, `eway-bills-${d.today}.json`, 'application/json'));
  const cancel = async (r: EwayRow) => { const reason = await askText(r.status === 'active' ? t('Why was it cancelled on the portal? Do this only after cancelling it there.') : t('Why is it not needed?')); if (reason) await run(() => send(`${EWAY}/${r.id}/cancel`, { reason })); };
  const state = (r: EwayRow) => {
    if (r.status === 'cancelled') return <><Badge tone="grey">{t('Cancelled')}</Badge><div className="text-xs">{r.cancelReason}</div></>;
    if (r.status === 'ready') return <Badge tone="warn">{t('Number awaited')}</Badge>;
    return !r.validTo ? <Badge tone="ok">{t('Has its number')}</Badge> : <Badge tone={r.validTo < d.today ? 'grey' : r.validTo === d.today ? 'bad' : 'ok'}>{r.validTo < d.today ? t('Ended on {day}', { day: dayText(r.validTo) }) : t('Valid until {day}', { day: dayText(r.validTo) })}</Badge>;
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind="error">{err}</Message>
      {form && <EwayForm key={form} invoiceId={form} onDone={(saved) => { setForm(''); if (saved) list.refetch(); }} />}
      {numbering && <EwayNumber key={numbering.id} row={numbering} today={d.today} onDone={(saved) => { setNumbering(null); if (saved) list.refetch(); }} />}
      <Card title={t('Goods bills that may need one')}>
        <p className="mt-0 text-sm text-muted-foreground">{t('Bills of the last 30 days with goods above ₹50,000 (₹1 lakh inside some states). States change their limit, so check yours. It is needed only when the goods travel.')}</p>
        <DataTable rows={d.waiting} rowKey={(w) => w.invoiceId} empty={t('No bill is waiting.')} columns={[
          { key: 'number', label: t('Number'), render: (w) => <><Link href={`/app/invoices/${w.invoiceId}`}>{w.number}</Link><div className="text-xs text-muted-foreground">{dayText(w.day)}</div></> },
          { key: 'name', label: t('Customer'), render: (w) => w.name },
          { key: 'total', label: t('Amount'), align: 'right', render: (w) => inr(w.totalPaise, 2) },
          { key: 'do', label: '', align: 'right', render: (w) => <Button size="sm" onClick={() => setForm(w.invoiceId)}>{t('Prepare')}</Button> },
        ]} />
      </Card>
      {d.rows.length > 0 && (
        <Card title={t('E-way bills')} actions={<>
          {ready.length > 0 && <Button size="sm" onClick={() => void file(ready)}>{t('Make the file ({n})', { n: Math.min(ready.length, 100) })}</Button>}
          <a className="btn ghost sm" href={PORTAL} target="_blank" rel="noopener noreferrer">{t('Open the portal')}</a>
        </>}>
          {ready.length > 0 && <p className="mt-0 text-sm text-muted-foreground">{t('On the portal: E-way bill, Generate Bulk, choose the file. Then write the number it gives here.')}</p>}
          <DataTable rows={d.rows} rowKey={(r) => r.id} columns={[
            { key: 'number', label: t('Number'), render: (r) => <>{r.number ? <b>{r.number}</b> : <span className="text-muted-foreground">{t('None yet')}</span>}<div className="text-xs"><Link href={`/app/invoices/${r.invoiceId}`}>{r.invoice}</Link> · {r.name}</div></> },
            { key: 'state', label: t('Status'), render: state },
            { key: 'way', label: t('Goes to'), render: (r) => <>{r.to}<div className="text-xs text-muted-foreground">{[r.km ? `${r.km} km` : '', r.vehicleNo].filter(Boolean).join(' · ')}</div></> },
            { key: 'do', label: '', align: 'right', render: (r) => r.status !== 'cancelled' && <div className="flex flex-wrap justify-end gap-1">
              {r.status === 'ready' && <><Button size="sm" onClick={() => setNumbering(r)}>{t('Write the number')}</Button><Button size="sm" variant="outline" onClick={() => setForm(r.invoiceId)}>{t('Edit')}</Button></>}
              {r.status === 'active' && <Button size="sm" variant="outline" onClick={() => setNumbering(r)}>{t('Extended')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => void cancel(r)}>{r.status === 'active' ? t('Cancelled on the portal') : t('Not needed')}</Button>
            </div> },
          ]} />
        </Card>
      )}
    </div>
  );
}
