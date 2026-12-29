'use client';

import { useState } from 'react';
import { Button, Card, DataTable, Message, Tabs } from '@/components/ui';
import { PeriodPicker } from './PeriodPicker';
import type { Go } from './OverviewTab';
import { amount, BOOKS, dayText, drCr, periods, type BooksOpen, type Report } from '@/lib/books';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { BOOK_GROUPS, type ReportPart } from '@ubos/shared';

type Kind = 'sheet' | 'pl' | 'trial';
/** One side of a report: groups with their accounts, and the sum at the end. */
function Side({ title, parts, sum, sumLabel, open }: { title: string; parts: ReportPart[]; sum: number; sumLabel: string; open: (code: string) => void }) {
  return (
    <section className="flex min-w-0 flex-col">
      <h3 className="m-0 mb-2 text-sm">{title}</h3>
      {parts.map((g) => (
        <div key={g.group} className="mb-3">
          <div className="flex justify-between gap-3 border-0 border-b border-solid border-line pb-1 text-sm font-semibold"><span>{t(g.label)}</span><span className="tabular-nums">{amount(g.paise)}</span></div>
          {g.rows.map((r) => {
            const line = <><span className="min-w-0 break-words">{t(r.name)}</span><span className="shrink-0 tabular-nums">{amount(r.paise)}</span></>, look = 'flex w-full justify-between gap-3 py-1 pl-3 text-sm text-muted';
            return r.code === 'profit' || r.code === 'earlier' ? <div key={r.code} className={look}>{line}</div> : <button key={r.code} type="button" onClick={() => open(r.code)} className={`${look} cursor-pointer border-0 bg-transparent pr-0 text-left [font-family:inherit] hover:text-ink hover:underline`}>{line}</button>;
          })}
        </div>
      ))}
      <div className="mt-auto flex justify-between gap-3 border-0 border-t-2 border-solid border-ink pt-2 font-semibold"><span>{sumLabel}</span><span className="tabular-nums">{amount(sum)}</span></div>
    </section>
  );
}

export function ReportsTab({ home, go }: { home: BooksOpen; go: Go }) {
  const [kind, setKind] = useState<Kind>('sheet'), [p, setP] = useState(() => { const y = periods(home.today)[0][2]; return { ...y, from: y.from < home.startsOn ? home.startsOn : y.from }; }), [err, setErr] = useState('');
  const { data: r, error } = useApi<Report>(`${BOOKS}/report?from=${p.from}&to=${p.to}`), open = (account: string) => go('ledger', { account, from: p.from, to: p.to }), two = 'grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-2';
  const file = async () => { setErr(''); try { await downloadFile(`${BOOKS}/${kind}.csv?from=${p.from}&to=${p.to}`, `${kind === 'sheet' ? 'balance-sheet' : kind === 'pl' ? 'profit-and-loss' : 'trial-balance'}-${p.to}.csv`); } catch (x) { setErr(errorText(x)); } };
  return (
    <div className="flex flex-col gap-4">
      <Card><div className="flex flex-col gap-3 lg:flex-row lg:items-end"><PeriodPicker value={p} onChange={setP} today={home.today} startsOn={home.startsOn} /><div className="flex gap-2"><Button variant="outline" onClick={() => window.print()}>{t('Print')}</Button><Button variant="outline" onClick={() => void file()}>{t('Download')}</Button></div></div></Card>
      <Message kind="error">{err || error?.message}</Message>
      <Tabs value={kind} onChange={setKind} items={[['sheet', t('Balance sheet')], ['pl', t('Profit & loss')], ['trial', t('Trial balance')]]} />
      {r && kind === 'sheet' && (
        <Card title={t('Balance sheet on {day}', { day: dayText(r.to) })}>
          <div className={two}>
            <Side title={t('Where the money came from')} parts={r.sheet.liabilities} sum={r.sheet.liabilitiesPaise} sumLabel={t('In all')} open={open} />
            <Side title={t('What the business has')} parts={r.sheet.assets} sum={r.sheet.assetsPaise} sumLabel={t('In all')} open={open} />
          </div>
        </Card>
      )}
      {r && kind === 'pl' && (
        <Card title={t('Profit and loss, {from} to {to}', { from: dayText(r.from), to: dayText(r.to) })}>
          <div className={two}>
            <Side title={t('What was earned')} parts={r.pl.income} sum={r.pl.incomePaise} sumLabel={t('In all')} open={open} />
            <Side title={t('What it cost')} parts={r.pl.expense} sum={r.pl.expensePaise} sumLabel={t('In all')} open={open} />
          </div>
          <div className="mt-5 flex flex-col gap-1 rounded-lg bg-surface-2 p-3 text-sm">
            <div className="flex justify-between gap-3"><span>{t('Sales less cost of goods')}</span><span className="tabular-nums">{amount(r.pl.grossPaise)}</span></div>
            <div className="flex justify-between gap-3 text-base font-semibold"><span>{r.pl.profitPaise < 0 ? t('Loss') : t('Profit')}</span><span className={`tabular-nums ${r.pl.profitPaise < 0 ? 'text-bad' : 'text-ok'}`}>{amount(Math.abs(r.pl.profitPaise))}</span></div>
          </div>
        </Card>
      )}
      {kind === 'trial' && (
        <DataTable rows={r?.trial ?? null} rowKey={(x) => x.code} empty={t('Nothing in this time.')} columns={[
          { key: 'name', label: t('Account'), render: (x) => <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left text-brand [font-family:inherit] hover:underline" onClick={() => open(x.code)}>{t(x.name)}</button> },
          { key: 'group', label: t('Group'), render: (x) => t(BOOK_GROUPS[x.group].label) },
          { key: 'opening', label: t('Opening'), align: 'right', render: (x) => drCr(x.openingPaise) },
          { key: 'debit', label: t('Debit'), align: 'right', render: (x) => (x.debitPaise ? amount(x.debitPaise) : '') },
          { key: 'credit', label: t('Credit'), align: 'right', render: (x) => (x.creditPaise ? amount(x.creditPaise) : '') },
          { key: 'closing', label: t('Closing'), align: 'right', render: (x) => drCr(x.closingPaise) },
        ]} />
      )}
    </div>
  );
}
