'use client';

import { useState } from 'react';
import Link from 'next/link';
import { answerText, type QuestionType, type SurveyAnswer } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { apiKey, useApi, useQueryClient } from '@/lib/query';
import { askText } from '@/components/Dialogs';
import { Badge, Button, Card, Empty, Message, Stat, StatRow, Tabs } from '@/components/ui';
import { Stars } from './Stars';

interface Results {
  answers: number; average: number | null; happyPct: number | null; stars: number[]; asked: number; answeredOfAsked: number; responsePct: number | null; waiting: number; notSent: number;
  questions: { id: string; label: string; type: QuestionType; answers: number; average: number | null; counts: { label: string; count: number }[] }[];
}
interface Answer {
  id: string; kind: 'invite' | 'open'; rating: number; comment: string | null; answers: SurveyAnswer[]; answeredAt: string; isLow: boolean; customer: { id: string; code: string; name: string } | null; ticket: { id: string; number: number } | null;
  contactName: string | null; contactPhone: string | null; handledAt: string | null; handledNote: string | null; handledBy: string | null;
}
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

function Bar({ label, count, total }: { label: React.ReactNode; count: number; total: number }) {
  return (
    <div className="grid grid-cols-[minmax(80px,auto)_1fr_40px] items-center gap-2 text-sm">
      <span>{label}</span>
      <span className="h-2 overflow-hidden rounded bg-secondary"><span className="block h-full bg-primary" style={{ width: `${total ? (count / total) * 100 : 0}%` }} /></span>
      <span className="text-right tabular-nums">{count}</span>
    </div>
  );
}

export function SurveyFigures({ id }: { id: string }) {
  const { data: r, error } = useApi<Results>(`/api/v1/surveys/${id}/results`);
  if (!r) return <Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message>;
  if (!r.answers && !r.asked && !r.waiting) return <Card><Empty>{t('Nobody has been asked yet. Open a customer or a ticket and use the Ratings box there, or switch on the open link.')}</Empty></Card>;
  return (
    <div className="space-y-4">
      <StatRow>
        <Stat label={t('Average')} value={r.average === null ? '–' : `${r.average} / 5`} note={t('{n} answers', { n: r.answers })} />
        <Stat label={t('Happy customers')} value={r.happyPct === null ? '–' : `${r.happyPct}%`} note={t('4 or 5 stars')} />
        <Stat label={t('Answered after being asked')} value={r.responsePct === null ? '–' : `${r.responsePct}%`} note={t('{a} of {b}', { a: r.answeredOfAsked, b: r.asked })} />
        <Stat label={t('Waiting to be sent')} value={r.waiting} note={r.notSent ? t('{n} could not be sent', { n: r.notSent }) : undefined} />
      </StatRow>
      <Card title={t('Stars')}><div className="space-y-2">{[5, 4, 3, 2, 1].map((n) => <Bar key={n} label={<Stars value={n} />} count={r.stars[n - 1]} total={r.answers} />)}</div></Card>
      {r.questions.map((q) => (
        <Card key={q.id} title={q.label}>
          {q.type === 'rating' ? <p className="m-0 text-sm">{q.average === null ? '–' : <><b>{q.average} / 5</b> · {t('{n} answers', { n: q.answers })}</>}</p>
            : q.type === 'text' ? <p className="m-0 text-sm text-muted-foreground">{t('{n} written answers, see the Answers tab', { n: q.answers })}</p>
            : <div className="space-y-2">{q.counts.map((c) => <Bar key={c.label} label={q.type === 'yesno' ? t(c.label) : c.label} count={c.count} total={q.answers} />)}</div>}
        </Card>
      ))}
    </div>
  );
}

export function SurveyAnswers({ id, canExport }: { id: string; canExport: boolean }) {
  const [show, setShow] = useState<'all' | 'low' | 'open'>('all');
  const [page, setPage] = useState(1);
  const [err, setErr] = useState('');
  const qc = useQueryClient();
  const { data, error } = useApi<{ total: number; pages: number; canWork: boolean; rows: Answer[] }>(`/api/v1/surveys/${id}/answers?show=${show}&page=${page}`);
  const followUp = async (a: Answer) => {
    const note = await askText(t('What did you do for this customer?'));
    if (!note) return;
    setErr('');
    try { await api(`/api/v1/surveys/answers/${a.id}/follow-up`, { method: 'POST', body: { note } }); await qc.invalidateQueries({ queryKey: apiKey(`/api/v1/surveys/${id}/answers?show=${show}&page=${page}`) }); }
    catch (e) { setErr(e instanceof ApiError ? e.message : t('Could not save')); }
  };
  const download = async () => {
    try { const b = await api<Blob>(`/api/v1/surveys/${id}/answers.csv`); const u = URL.createObjectURL(new Blob([b], { type: 'text/csv' })); const a = document.createElement('a'); a.href = u; a.download = 'survey-answers.csv'; a.click(); URL.revokeObjectURL(u); }
    catch (e) { setErr(e instanceof ApiError ? e.message : t('Could not download')); }
  };
  return (
    <Card title={t('Answers')} actions={canExport && !!data?.total && <Button size="sm" variant="outline" onClick={download}>{t('Download CSV')}</Button>}>
      <Tabs value={show} onChange={(v) => { setShow(v); setPage(1); }} items={[['all', t('All')], ['low', t('Low ratings')], ['open', t('To follow up')]]} />
      <Message kind="error">{err || error?.message}</Message>
      {data && !data.rows.length && <Empty>{t('No answers here.')}</Empty>}
      <ul className="m-0 list-none divide-y divide-border p-0">
        {data?.rows.map((a) => (
          <li key={a.id} className="flex flex-col gap-1 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Stars value={a.rating} />
              <b>{a.customer ? <Link href={`/app/customers/${a.customer.id}`}>{a.customer.name}</Link> : a.contactName || t('No name given')}</b>
              {a.kind === 'open' && <Badge tone="grey">{t('Open link')}</Badge>}
              {a.isLow && (a.handledAt ? <Badge tone="ok">{t('Followed up')}</Badge> : <Badge tone="bad">{t('To follow up')}</Badge>)}
              <span className="text-xs text-muted-foreground">{day(a.answeredAt)}{a.contactPhone && ` · ${a.contactPhone}`}{a.ticket && <> · <Link href={`/app/tickets/${a.ticket.id}`}>{t('Ticket #{n}', { n: a.ticket.number })}</Link></>}</span>
            </div>
            {a.comment && <p className="m-0 whitespace-pre-line break-words">{a.comment}</p>}
            {a.answers.map((x) => <p key={x.id} className="m-0 break-words text-muted-foreground">{x.label} <span className="text-foreground">{x.type === 'rating' ? <Stars value={x.value as number} /> : x.type === 'yesno' ? t(answerText(x.value)) : answerText(x.value)}</span></p>)}
            {a.handledAt && <p className="m-0 text-xs text-muted-foreground">{a.handledBy}: {a.handledNote}</p>}
            {a.isLow && !a.handledAt && data.canWork && <Button size="sm" variant="outline" className="self-start" onClick={() => followUp(a)}>{t('Mark as followed up')}</Button>}
          </li>
        ))}
      </ul>
      {!!data && data.pages > 1 && <div className="flex items-center gap-2 pt-2 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('Newer')}</Button>{page} / {data.pages}<Button size="sm" variant="outline" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>{t('Older')}</Button></div>}
    </Card>
  );
}
