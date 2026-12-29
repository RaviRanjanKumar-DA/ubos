'use client';

import { useState } from 'react';
import { AccountSelect } from './AccountSelect';
import { Button, Card, Input, Message } from '@/components/ui';
import { accountName, amount, BOOKS, books, dayText, type BooksOpen } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';
import { BOOK_GROUPS, type BookLine } from '@ubos/shared';

interface Hint { startsOn: string; closed: boolean; lines: BookLine[] | null; number: string | null; known: BookLine[] }
const ALWAYS = ['cash', 'bank'];

/** What was there on the first day. Amounts are typed as people say them: what you have, and what you owe. */
export function OpeningCard({ home, reload }: { home: BooksOpen; reload: () => void }) {
  const { data } = useApi<Hint>(`${BOOKS}/opening`, { deps: [home.hasOpening] });
  return data ? <Form key={JSON.stringify(data)} hint={data} home={home} reload={reload} /> : null;
}
function Form({ hint, home, reload }: { hint: Hint; home: BooksOpen; reload: () => void }) {
  const owe = (code: string) => { const a = home.accounts.find((x) => x.code === code); return !!a && code !== 'drawings' && (BOOK_GROUPS[a.group].side === 'liability' || BOOK_GROUPS[a.group].side === 'income'); };
  const [rows, setRows] = useState(() => {
    const m = new Map((hint.lines ?? hint.known).filter((l) => l.a !== 'capital').map((l) => [l.a, l.p])), codes = [...new Set([...ALWAYS, ...home.accounts.filter((a) => a.money && a.own && !a.archived).map((a) => a.code), ...m.keys()])];
    return codes.map((a) => ({ a, v: m.has(a) ? String(((owe(a) ? -1 : 1) * m.get(a)!) / 100) : '' }));
  });
  const [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), lines = rows.filter((r) => r.a).map((r) => ({ a: r.a, p: (owe(r.a) ? -1 : 1) * (toPaise(r.v) ?? 0) })).filter((l) => l.p), capital = lines.reduce((n, l) => n + l.p, 0), can = home.mayManage && !hint.closed;
  const save = async () => { setBusy(true); setErr(''); setNote(''); try { await books('/opening', 'PUT', { lines }); setNote(t('Saved.')); reload(); } catch (x) { setErr(errorText(x)); } setBusy(false); };
  const put = (i: number, x: Partial<{ a: string; v: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...x } : r)));
  return (
    <Card title={t('Opening balances on {day}', { day: dayText(hint.startsOn) })}>
      <p className="m-0 mb-3 text-sm text-muted">{hint.lines ? t('Entered as {number}. Saving again replaces it.', { number: hint.number ?? '' }) : t('What was there on the morning of that day. What customers and suppliers owed is filled in from UBOS; your accountant has the rest in last year’s balance sheet.')}</p>
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => { const a = home.accounts.find((x) => x.code === r.a); return (
          <div key={i} className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-center gap-3">
            {a && i < ALWAYS.length ? <span className="text-sm">{accountName(a)}</span> : <AccountSelect label={t('Account')} accounts={home.accounts} value={r.a} onChange={(code) => put(i, { a: code })} disabled={!can} allow={(x) => x.code !== 'earlier' && x.code !== 'capital' && (x.code === r.a || !rows.some((y) => y.a === x.code))} />}
            <Input inputMode="decimal" disabled={!can} aria-label={t('Amount (₹)')} placeholder={r.a && owe(r.a) ? t('What you owed (₹)') : t('What you had (₹)')} value={r.v} onChange={(e) => put(i, { v: e.target.value })} />
          </div>
        ); })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">{can && <Button size="sm" variant="outline" onClick={() => setRows([...rows, { a: '', v: '' }])}>{t('Add an account')}</Button>}<span>{t('Owner’s capital comes to {amount}', { amount: amount(capital) })}</span></div>
      <Message kind="error">{err}</Message><Message kind="notice">{note}</Message>
      {can && <div className="mt-3"><Button disabled={busy} onClick={() => void save()}>{t('Save')}</Button></div>}
      {hint.closed && <p className="m-0 mt-3 text-sm text-muted">{t('A year is closed, so these stay as they are.')}</p>}
    </Card>
  );
}
