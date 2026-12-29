'use client';

import { useRef, useState } from 'react';
import { LineWindow } from './LineWindow';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Empty, Field, Message, Select, Tabs } from '@/components/ui';
import { apiUpload } from '@/lib/api';
import { accountName, amount, BOOKS, books, dayText, statementText, type BankList, type BankSummary, type BooksOpen, type StatementRow } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

interface Read { importId: string; added: number; known: number; outside: number; skipped: number; matched: number }

function Agree({ s }: { s: BankSummary }) {
  const row = (label: string, paise: number, strong = false) => <div className={`flex justify-between gap-3 py-1 text-sm ${strong ? 'font-semibold' : ''}`}><span className="min-w-0">{label}</span><span className="shrink-0 tabular-nums">{amount(paise)}</span></div>;
  return (
    <Card title={t('Do bank and books agree on {day}?', { day: dayText(s.lastDay) })}>
      {row(t('In the books'), s.booksPaise)}
      {row(t('{n} payments of the books are not on the statement', { n: s.notInBankCount }), -s.notInBankPaise)}
      {row(t('{n} lines of the statement are not in the books', { n: s.notInBooksCount }), s.notInBooksPaise)}
      {s.bankPaise !== null && row(t('The bank says'), s.bankPaise, true)}
      {s.differencePaise === 0 ? <p className="m-0 mt-2 text-sm"><Badge tone="ok">{t('They agree')}</Badge></p> : s.differencePaise !== null && <p className="m-0 mt-2 text-sm"><Badge tone="warn">{t('{amount} not explained', { amount: amount(s.differencePaise) })}</Badge> {t('Most often the opening balance of this account is missing or a part of the statement was not read in.')}</p>}
      {!!s.notInBank.length && <details className="mt-3 text-sm"><summary className="cursor-pointer">{t('In the books, not at the bank')}</summary><ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">{s.notInBank.map((l) => <li key={l.key} className="flex justify-between gap-3"><span className="min-w-0">{dayText(l.day)} · {[l.party, t(l.text), l.ref].filter(Boolean).join(' · ')}</span><span className="shrink-0 tabular-nums">{amount(l.paise)}</span></li>)}</ul></details>}
    </Card>
  );
}

export function BankTab({ home, reload }: { home: BooksOpen; reload: () => void }) {
  const banks = home.accounts.filter((a) => a.money && !a.archived && a.code !== 'cash'), [account, setAccount] = useState('bank'), [status, setStatus] = useState<'open' | 'done' | 'ignored'>('open'), [page, setPage] = useState(1);
  const { data: d, error, refetch } = useApi<BankList>(`${BOOKS}/bank?account=${encodeURIComponent(account)}&status=${status}&page=${page}`), pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [read, setRead] = useState<Read | null>(null), [line, setLine] = useState<StatementRow | null>(null);
  const again = () => { refetch(); reload(); };
  const act = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f(); again(); } catch (x) { setErr(errorText(x)); } setBusy(false); };
  const load = (file: File) => act(async () => { setRead(null); const text = await statementText(file); setRead(await apiUpload<Read>(`${BOOKS}/bank/import?account=${encodeURIComponent(account)}`, new Blob([text], { type: 'application/octet-stream' }))); setStatus('open'); setPage(1); });
  const does = (id: string, what: string, body: unknown = {}) => act(() => books(`/bank/lines/${id}/${what}`, 'POST', body)), name = (code: string) => { const a = home.accounts.find((x) => x.code === code); return a ? accountName(a) : ''; };
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label={t('Bank account')} className="min-w-0 flex-1" hint={t('More bank accounts are added under Settings.')}><Select value={account} onChange={(e) => { setAccount(e.target.value); setPage(1); setRead(null); }} options={banks.map((a) => [a.code, accountName(a)])} /></Field>
          {home.mayManage && <><input ref={pick} type="file" className="hidden" aria-label={t('Bank statement')} accept=".csv,.txt,.tsv,.xlsx,.xls" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file); }} /><Button disabled={busy} onClick={() => pick.current?.click()}>{busy ? t('One moment…') : t('Read a statement')}</Button></>}
        </div>
        <p className="m-0 mt-3 text-xs text-muted">{t('Download the statement as Excel or CSV from your net banking. UBOS keeps only its lines, not the file. The same file twice does no harm.')}</p>
      </Card>
      <Message kind="error">{err || error?.message}</Message>
      {read && <Message kind="notice">{t('{n} lines read, {m} found in the books by themselves.', { n: read.added, m: read.matched })} {!!read.known && t('{n} were already here.', { n: read.known })} {!!read.outside && t('{n} are from before the books start.', { n: read.outside })} {!!read.added && <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(t('Take the {n} lines of this file out again?', { n: read.added }), t('Take out'))) await act(async () => { await books(`/bank/import?importId=${read.importId}`, 'DELETE'); setRead(null); }); }}>{t('Wrong file? Take it out')}</Button>}</Message>}
      {d?.summary && <Agree s={d.summary} />}
      {d?.summary ? <>
        <Tabs value={status} onChange={(s) => { setStatus(s); setPage(1); }} items={[['open', `${t('To do')} (${d.count.open ?? 0})`], ['done', `${t('Done')} (${d.count.done ?? 0})`], ['ignored', `${t('Left out')} (${d.count.ignored ?? 0})`]]} />
        {!d.rows.length && <Empty>{status === 'open' ? t('Every line of the statement is in the books.') : t('Nothing here.')}</Empty>}
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {d.rows.map((l) => { const best = l.suggestions?.[0], tone = l.paise < 0 ? 'text-bad' : 'text-ok'; return (
            <li key={l.id} className="card m-0 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="break-words text-sm">{l.text || t('No text')}</div><div className="text-xs text-muted">{dayText(l.day)}{l.ref && ` · ${l.ref}`}</div></div><div className={`shrink-0 font-semibold tabular-nums ${tone}`}>{l.paise > 0 ? '+' : ''}{amount(l.paise)}</div></div>
              {l.status === 'open' && home.mayManage && (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  {best && <Button size="sm" disabled={busy} onClick={() => void does(l.id, 'match', { keys: [best.key] })}>{t('It is: {what}', { what: [best.party, best.ref || t(best.text), dayText(best.day)].filter(Boolean).join(', ') })}</Button>}
                  {!best && l.habit && l.habit !== 'gateway' && <Button size="sm" disabled={busy} onClick={() => void does(l.id, 'file', { account: l.habit })}>{t('Put it under “{account}” again', { account: name(l.habit) })}</Button>}
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setLine(l)}>{best || l.habit && l.habit !== 'gateway' ? t('Something else') : t('What was this?')}</Button>
                </div>
              )}
              {l.status === 'done' && <div className="flex flex-col gap-1 text-sm">{l.matches?.map((m) => <div key={m.key} className="flex flex-wrap items-center gap-2"><Badge tone={m.gone ? 'bad' : 'ok'}>{m.gone ? t('Changed since') : t('In the books')}</Badge><span className="min-w-0">{[m.party, m.ref, t(m.text)].filter(Boolean).join(' · ')}</span></div>)}{l.matches?.some((m) => m.gone) && <span className="text-xs text-muted">{t('This payment was cancelled or its amount was changed. Open the line again and choose the right one.')}</span>}</div>}
              {l.status !== 'open' && home.mayManage && <Button size="sm" variant="ghost" className="self-start" disabled={busy} onClick={() => void does(l.id, 'reopen')}>{t('Open it again')}</Button>}
            </li>
          ); })}
        </ul>
        {d.pages > 1 && <div className="flex items-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page < 2} onClick={() => setPage(page - 1)}>{t('Back')}</Button>{page} / {d.pages}<Button size="sm" variant="outline" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>{t('Next')}</Button></div>}
      </> : d && <Empty>{t('No statement of this account yet.')}</Empty>}
      {line && <LineWindow home={home} line={line} bank={account} onClose={() => setLine(null)} onDone={() => { setLine(null); again(); }} />}
    </div>
  );
}
