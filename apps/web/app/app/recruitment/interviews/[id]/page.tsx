'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { INTERVIEW_MODES, type InterviewMode } from '@ubos/shared';
import { Stars } from '@/components/surveys/Stars';
import { Button, Card, Field, Message, PageHeader } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { ADVICE, openResume, RECRUIT_API, recruit } from '@/lib/recruitment';

interface View { id: string; startsAt: string; minutes: number; mode: InterviewMode; place: string | null; status: string; candidate: { name: string; city: string | null; years: number | null; message: string | null; answers: { label: string; value: string }[]; resumeName: string | null; mobile: string | null }; job: { title: string; description: string; skills: string[] }; feedback: { rating: number; advice: string; text: string | null } | null }

function FeedbackForm({ v }: { v: View }) {
  const [rating, setRating] = useState(v.feedback?.rating ?? null), [advice, setAdvice] = useState(v.feedback?.advice ?? ''), [text, setText] = useState(v.feedback?.text ?? ''), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) return setMsg({ kind: 'error', text: t('Please choose the stars') });
    setBusy(true);
    try { await recruit(`/interviews/${v.id}/feedback`, 'PUT', { rating, advice, text: text || null }); setMsg({ kind: 'notice', text: t('Saved. Thank you.') }); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); }
    setBusy(false);
  };
  return (
    <Card title={t('Your feedback')}>
      <form onSubmit={save} className="flex flex-col gap-3">
        {msg && <Message kind={msg.kind}>{msg.text}</Message>}
        <Stars label={t('Your feedback')} value={rating} onPick={setRating} />
        <fieldset className="m-0 flex flex-wrap gap-x-5 gap-y-2 border-0 p-0"><legend className="mb-1 p-0 text-sm font-medium">{t('Your advice')}</legend>{Object.entries(ADVICE).map(([k, l]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" name="advice" required checked={advice === k} onChange={() => setAdvice(k)} />{t(l)}</label>)}</fieldset>
        <Field label={t('What did you notice?')} hint={t('Write about the work: skills, experience, answers. The candidate may ask to see what is kept about them.')}><textarea className="input" rows={5} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div><Button type="submit" disabled={busy}>{t('Save')}</Button></div>
      </form>
    </Card>
  );
}

/** One interview for the person who holds it. */
export default function InterviewPage() {
  const { id } = useParams<{ id: string }>(), { data: v, error } = useApi<View>(`${RECRUIT_API}/interviews/${id}`), [err, setErr] = useState('');
  if (!v) return <Message kind="error">{error?.message}</Message>;
  const c = v.candidate;
  return (
    <>
      <PageHeader title={c.name} note={v.job.title} actions={<a className="btn ghost" href="/app/recruitment/interviews">{t('My interviews')}</a>} />
      <Message kind="error">{err}</Message>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <Card title={istWhen(v.startsAt)}>
          <p className="mt-0 text-sm">{t(INTERVIEW_MODES[v.mode])}, {t('{n} minutes', { n: v.minutes })}{v.mode === 'office' && v.place ? ` · ${v.place}` : ''}</p>
          <div className="flex flex-wrap gap-2">
            {v.mode === 'video' && v.place && <a className="btn sm" href={v.place} target="_blank" rel="noreferrer">{t('Join by video')}</a>}
            {c.mobile && <a className="btn sm" href={`tel:${c.mobile}`}>{t('Call {number}', { number: c.mobile })}</a>}
            {c.resumeName && <Button size="sm" variant="outline" onClick={() => void openResume(`/interviews/${v.id}`, c.resumeName!).catch((e) => setErr(errorText(e)))}>{t('Download the résumé')}</Button>}
          </div>
          <p className="mb-0 text-sm text-muted-foreground">{[c.city, c.years != null && t('{n} years', { n: c.years })].filter(Boolean).join(' · ')}</p>
          {c.message && <p className="whitespace-pre-wrap break-words text-sm">{c.message}</p>}
          {c.answers.map((a) => <div key={a.label} className="mt-3 text-sm"><div className="text-muted-foreground">{a.label}</div><div className="break-words">{['Yes', 'No'].includes(a.value) ? t(a.value) : a.value}</div></div>)}
        </Card>
        <FeedbackForm v={v} />
        <Card title={t('The job')}><p className="m-0 whitespace-pre-wrap break-words text-sm">{v.job.description}</p></Card>
      </div>
    </>
  );
}
