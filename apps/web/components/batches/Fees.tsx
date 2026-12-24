'use client';

import Link from 'next/link';
import { useState } from 'react';
import { monthName, type FeeKind } from '@ubos/shared';
import { api } from '@/lib/api';
import { dayText, type Batch, type FeeRow, type FeeSheet } from '@/lib/batches';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable, Input, Message, Stat, StatRow, type Tone } from '@/components/ui';

const STATE: Record<FeeRow['state'], [string, Tone]> = { unbilled: ['No bill yet', 'warn'], free: ['Free', 'grey'], paid: ['Paid', 'ok'], due: ['To be paid', 'brand'], overdue: ['Overdue', 'bad'] };
interface Billed { billed: number; problems: { name: string; why: string }[] }

/** Fees of a month: who is billed, who paid, and the button that makes the missing bills. */
export function Fees({ batch }: { batch: Batch }) {
  const [month, setMonth] = useState(batch.today.slice(0, 7));
  const [out, setOut] = useState<Billed | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/api/v1/batches/${batch.id}/fees`;
  const { data, error, refetch } = useApi<FeeSheet>(`${path}?month=${month}`);
  const kind = (batch.feeKind ?? 'none') as FeeKind;
  const bill = async (students?: string[]) => {
    const n = students?.length ?? data!.unbilled;
    if (!(await askConfirm(t('Make {n} GST bills now? A bill cannot be changed later, only cancelled.', { n })))) return;
    setBusy(true); setErr(''); setOut(null);
    try { setOut(await api<Billed>(path, { method: 'POST', body: { month, ...(students ? { students } : {}) } })); await refetch(); } catch (x) { setErr(t(errorText(x))); }
    setBusy(false);
  };
  if (kind === 'none') return <Card title={t('Fees')}><p className="m-0 text-sm text-muted-foreground">{t('This batch has no fee. Set one under Settings.')}</p></Card>;
  return (
    <>
      {batch.autoBillNote && <Message kind="error">{t('Automatic bills')}: {batch.autoBillNote}</Message>}
      {!!data?.rows.length && <StatRow><Stat label={t('Billed')} value={inr(data.billedPaise)} /><Stat label={t('Still to come')} value={inr(data.duePaise)} /></StatRow>}
      <Card title={kind === 'monthly' ? t('Fees of {month}', { month: monthName(month) }) : t('One-time fee')} actions={<>{kind === 'monthly' && <Input type="month" aria-label={t('Month')} className="w-40" value={month} onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setOut(null); } }} />}{batch.canBill && !!data?.unbilled && <Button size="sm" disabled={busy} onClick={() => bill()}>{busy ? t('Making…') : t('Make {n} bills', { n: data.unbilled })}</Button>}</>}>
        <Message kind="error">{err || error?.message}</Message>
        {out && <Message kind={out.problems.length ? 'error' : 'notice'}>{t('{n} bills made.', { n: out.billed })}{out.problems.map((p) => <span key={p.name} className="block">{p.name}: {t(p.why)}</span>)}</Message>}
        <DataTable rows={data?.rows ?? (error ? [] : null)} rowKey={(r) => r.id} empty={t('Nobody has a fee for this month.')} columns={[
          { key: 'name', label: t('Student'), render: (r) => <>{r.name}{r.number && <div className="text-xs"><Link href={`/app/invoices/${r.invoiceId}`}>{r.number}</Link></div>}</> },
          { key: 'fee', label: t('Amount'), align: 'right', render: (r) => (r.invoiceId ? inr(r.totalPaise) : r.feePaise ? <>{inr(r.feePaise)}<div className="text-xs text-muted-foreground">{t('before GST')}</div></> : '—') },
          { key: 'state', label: t('Status'), render: (r) => <><Badge tone={STATE[r.state][1]}>{t(STATE[r.state][0])}</Badge>{r.dueAt && r.duePaise > 0 && <div className="text-xs text-muted-foreground">{t('Due')} {dayText(istDay(new Date(r.dueAt)))}{r.duePaise < r.totalPaise ? ` · ${inr(r.duePaise)}` : ''}</div>}</> },
          { key: 'go', label: '', align: 'right', render: (r) => (r.invoiceId ? <Link className="btn sm outline" href={`/app/invoices/${r.invoiceId}`}>{r.state === 'paid' ? t('Open') : t('Take payment')}</Link> : r.state === 'unbilled' && batch.canBill && <Button size="sm" variant="outline" disabled={busy} onClick={() => bill([r.id])}>{t('Make bill')}</Button>) },
        ]} />
      </Card>
    </>
  );
}
