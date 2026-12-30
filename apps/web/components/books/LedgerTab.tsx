'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AccountSelect } from './AccountSelect';
import { PeriodPicker } from './PeriodPicker';
import { Button, Card, DataTable, Field, Message, Select } from '@/components/ui';
import { amount, BOOKS, dayText, drCr, periods, type BooksOpen, type DayRow, type Ledger } from '@/lib/books';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { POSTING_KINDS, type PostingKind } from '@ubos/shared';

const What = ({ x }: { x: { kind: PostingKind; ref: string; link: string | null; text: string; party: string | null } }) => <div className="min-w-0"><div>{x.link ? <Link href={x.link}>{t(POSTING_KINDS[x.kind])} {x.ref}</Link> : <>{t(POSTING_KINDS[x.kind])} {x.ref}</>}</div><div className="text-xs text-muted">{[x.party, t(x.text)].filter(Boolean).join(' · ')}</div></div>;

/** One account from paper to paper, or every paper of a time (day book). */
export function LedgerTab({ home, account: first, from, to }: { home: BooksOpen; account?: string; from?: string; to?: string }) {
  const [mode, setMode] = useState<'account' | 'all'>('account'), [account, setAccount] = useState(first || 'bank'), [err, setErr] = useState('');
  const [p, setP] = useState(() => { const y = periods(home.today)[0][2]; return { from: from || (y.from < home.startsOn ? home.startsOn : y.from), to: to || y.to }; });
  const range = `from=${p.from}&to=${p.to}`, l = useApi<Ledger>(mode === 'account' && account ? `${BOOKS}/ledger?account=${encodeURIComponent(account)}&${range}` : null), d = useApi<{ rows: DayRow[]; more: boolean; total: number }>(mode === 'all' ? `${BOOKS}/daybook?${range}` : null);
  const file = async () => { setErr(''); try { await downloadFile(`${BOOKS}/${mode === 'all' ? 'daybook' : 'ledger'}.csv?${range}&account=${encodeURIComponent(account)}`, `${mode === 'all' ? 'day-book' : 'ledger'}-${p.from}-${p.to}.csv`); } catch (x) { setErr(errorText(x)); } };
  const line = (label: string, paise: number) => <div className="flex justify-between gap-3 text-sm font-semibold"><span>{label}</span><span className="tabular-nums">{drCr(paise)}</span></div>;
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            <Field label={t('Show')}><Select value={mode} onChange={(e) => setMode(e.target.value as 'account')} options={[['account', t('One account (ledger)')], ['all', t('Every paper (day book)')]]} /></Field>
            {mode === 'account' && <Field label={t('Account')}><AccountSelect accounts={home.accounts} value={account} onChange={setAccount} allow={(a) => a.code !== 'earlier'} /></Field>}
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end"><PeriodPicker value={p} onChange={setP} today={home.today} startsOn={home.startsOn} /><Button variant="outline" onClick={() => void file()}>{t('Download')}</Button></div>
        </div>
      </Card>
      <Message kind="error">{err || l.error?.message || d.error?.message}</Message>
      {mode === 'account' && account && <>
        {l.data && line(t('Opening balance'), l.data.openingPaise)}
        <DataTable rows={l.data?.rows ?? null} rowKey={(x) => x.key} empty={t('Nothing in this time.')} columns={[
          { key: 'day', label: t('Date'), render: (x) => <span className="whitespace-nowrap">{dayText(x.day)}</span> }, { key: 'what', label: t('What'), render: (x) => <What x={x} /> }, { key: 'other', label: t('Other account'), render: (x) => x.other.map((o) => t(o)).join(', ') },
          { key: 'dr', label: t('Debit'), align: 'right', render: (x) => (x.paise > 0 ? amount(x.paise) : '') }, { key: 'cr', label: t('Credit'), align: 'right', render: (x) => (x.paise < 0 ? amount(-x.paise) : '') }, { key: 'bal', label: t('Balance'), align: 'right', render: (x) => <span className="whitespace-nowrap">{drCr(x.balancePaise)}</span> },
        ]} />
        {l.data && line(t('Closing balance'), l.data.closingPaise)}
      </>}
      {mode === 'all' && (
        <DataTable rows={d.data?.rows ?? null} rowKey={(x) => x.key} empty={t('Nothing in this time.')} columns={[
          { key: 'day', label: t('Date'), render: (x) => <span className="whitespace-nowrap">{dayText(x.day)}</span> }, { key: 'what', label: t('What'), render: (x) => <What x={x} /> },
          { key: 'lines', label: t('Accounts'), render: (x) => <div className="flex min-w-56 flex-col gap-0.5 text-sm">{x.lines.map((l) => <div key={l.code} className={`flex justify-between gap-4 ${l.paise < 0 ? 'pl-4 text-muted' : ''}`}><span>{t(l.name)}</span><span className="whitespace-nowrap tabular-nums">{drCr(l.paise)}</span></div>)}</div> },
        ]} />
      )}
      {(l.data?.more || d.data?.more) && <p className="m-0 text-sm text-muted">{t('This is only the first part. Choose a shorter time, or download the file for everything.')}</p>}
    </div>
  );
}
