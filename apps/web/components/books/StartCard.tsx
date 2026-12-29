'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { books, dayText } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

export function StartCard({ startsOn, today, mayManage, reload }: { startsOn: string; today: string; mayManage: boolean; reload: () => void }) {
  const [day, setDay] = useState(startsOn), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const start = async () => { setBusy(true); setErr(''); try { await books('/start', 'POST', { startsOn: day }); reload(); } catch (x) { setErr(errorText(x)); } setBusy(false); };
  return (
    <Card title={t('Start your books')}>
      <ul className="m-0 mb-4 flex list-none flex-col gap-2 p-0 text-sm">
        {[t('UBOS writes them by itself: every bill, payment, expense, purchase and salary from this day on is entered on both sides.'), t('You add only what UBOS cannot know: what was in the bank on the first day, loans, the owner’s money.'), t('Nothing in your bills changes. You can look at the books first and settle details later.')].map((x) => <li key={x} className="flex gap-2"><span aria-hidden className="text-ok">✓</span>{x}</li>)}
      </ul>
      <Message kind="error">{err}</Message>
      {mayManage ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label={t('First day of the books')} hint={t('Usually 1 April, the start of the financial year.')}><Input type="date" max={today} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
          <Button disabled={busy || !day} onClick={() => void start()}>{t('Start on {day}', { day: day ? dayText(day) : '' })}</Button>
        </div>
      ) : <p className="m-0 text-sm text-muted">{t('Somebody with the right to write in the books has to start them.')}</p>}
    </Card>
  );
}
