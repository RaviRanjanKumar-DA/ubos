'use client';

import { useState } from 'react';
import { askConfirm, askText } from '@/components/Dialogs';
import { Badge, Button, Card, Message } from '@/components/ui';
import { amount, BOOKS, books, dayText, yearName, type BooksOpen, type Years } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

export function YearsCard({ home, reload }: { home: BooksOpen; reload: () => void }) {
  const { data: d, refetch } = useApi<Years>(`${BOOKS}/years`), [err, setErr] = useState(''), [busy, setBusy] = useState(false), n = d?.next, last = d?.closes.find((c) => !c.reopenedAt);
  const act = async (path: string, body: unknown) => { setBusy(true); setErr(''); try { await books(path, 'POST', body); refetch(); reload(); } catch (x) { setErr(errorText(x)); } setBusy(false); };
  const close = async () => { if (n && await askConfirm(t('Close the year {year}? After that no entries can be made in it. It can be opened again.', { year: yearName(n.closesOn) }), t('Close the year'))) await act('/close', { closesOn: n.closesOn }); };
  const reopen = async () => { const reason = await askText(t('Why is the year opened again?')); if (reason) await act('/reopen', { reason }); };
  return (
    <Card title={t('Closing the year')}>
      <Message kind="error">{err}</Message>
      {n && !n.ready && <p className="m-0 text-sm text-muted">{t('The year {year} runs until {day}. It can be closed after that.', { year: yearName(n.closesOn), day: dayText(n.closesOn) })}</p>}
      {n?.ready && (
        <div className="flex flex-col gap-2 text-sm">
          <span>{t('The year {year} is over.', { year: yearName(n.closesOn) })} <strong>{n.profitPaise < 0 ? t('Loss') : t('Profit')} {amount(Math.abs(n.profitPaise))}</strong></span>
          {([[n.hasOpening, t('Opening balances are entered')], [!n.openLines, n.openLines ? t('{n} lines of the bank statement are waiting.', { n: n.openLines }) : t('Every line of the bank statement is done')], ...(n.hasStock ? [[n.stockWritten, t('The value of the stock on {day} is written down', { day: dayText(n.closesOn) })]] : [])] as [boolean, string][]).map(([ok, text]) => <span key={text} className="flex gap-2"><span aria-hidden className={ok ? 'text-ok' : 'text-bad'}>{ok ? '✓' : '✗'}</span><span className="sr-only">{ok ? t('Done') : t('To do')}</span>{text}</span>)}
          {home.mayManage && <div className="mt-2"><Button disabled={busy} onClick={() => void close()}>{t('Close the year')}</Button></div>}
        </div>
      )}
      {!!d?.closes.length && (
        <ul className="m-0 mt-4 flex list-none flex-col gap-3 p-0 text-sm">
          {d.closes.map((c) => (
            <li key={c.id} className="border-0 border-t border-solid border-line pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><span>{yearName(c.closesOn)} <Badge tone={c.reopenedAt ? 'grey' : 'ok'}>{c.reopenedAt ? t('Opened again') : t('Closed')}</Badge> <span className="text-muted">{c.reopenedAt ? c.reopenedBy : c.createdBy}</span></span>{home.mayManage && c.id === last?.id && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void reopen()}>{t('Open the year again')}</Button>}</div>
              {!!c.changed.length && <div className="mt-2 flex flex-col gap-1"><span className="text-bad">{t('Papers of this year were changed after closing. The books still go by the closed amounts. Open the year again and close it once more to take the change over.')}</span>{c.changed.map((x) => <span key={x.name} className="flex justify-between gap-3"><span>{t(x.name)}</span><span className="tabular-nums">{amount(Math.abs(x.thenPaise))} → {amount(Math.abs(x.nowPaise))}</span></span>)}</div>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
