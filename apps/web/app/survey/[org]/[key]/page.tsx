'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import type { AnswerValue, SurveyQuestion } from '@ubos/shared';
import { API_URL } from '@/lib/api';
import { setLanguage, t } from '@/lib/i18n';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { Stars } from '@/components/surveys/Stars';
import { Button, Card, Field, Input, Message } from '@/components/ui';

type Page = { organization: string; state: 'open' | 'answered' | 'expired'; thanks: string | null; reviewUrl?: string | null; open?: boolean; question?: string; intro?: string | null; questions?: SurveyQuestion[] };
type Values = Record<string, AnswerValue>;

function Question({ q, value, set }: { q: SurveyQuestion; value: AnswerValue | undefined; set: (v: AnswerValue) => void }) {
  if (q.type === 'text') return <Field label={`${q.label}${q.required ? ' *' : ''}`}><textarea className="input" rows={3} maxLength={1000} required={q.required} value={(value as string) ?? ''} onChange={(e) => set(e.target.value)} /></Field>;
  const choices: [string, AnswerValue][] = q.type === 'yesno' ? [[t('Yes'), true], [t('No'), false]] : (q.options ?? []).map((o) => [o, o]);
  return (
    <fieldset className="m-0 min-w-0 space-y-2 border-0 p-0">
      <legend className="p-0 text-sm font-medium">{q.label}{q.required && ' *'}</legend>
      {q.type === 'rating' ? <Stars name={q.id} label={q.label} value={(value as number) ?? null} onPick={set} />
        : <div className="flex flex-wrap gap-x-5 gap-y-2">{choices.map(([label, v]) => <label key={label} className="flex items-center gap-2 text-sm"><input type="radio" name={q.id} required={q.required} checked={value === v} onChange={() => set(v)} />{label}</label>)}</div>}
    </fieldset>
  );
}

/** The page a customer answers a survey on. No sign-in; Hindi when the phone is in Hindi. */
export default function SurveyAnswerPage() {
  const { org, key } = useParams<{ org: string; key: string }>();
  const url = `${API_URL}/public/surveys/${encodeURIComponent(org)}/${encodeURIComponent(key)}`;
  const [page, setPage] = useState<Page | null>(null);
  const [err, setErr] = useState('');
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [answers, setAnswers] = useState<Values>({});
  const [who, setWho] = useState({ name: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const human = useHumanCheck();

  useEffect(() => {
    if (navigator.language.toLowerCase().startsWith('hi')) setLanguage('hi');
    fetch(url).then(async (r) => { const b = await r.json().catch(() => ({})); if (r.ok) setPage(b); else setErr(r.status === 404 ? t('This survey is not open') : b.message ?? t('This page could not be loaded')); }).catch(() => setErr(t('This page could not be loaded')));
  }, [url]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) return setErr(t('Please choose the stars'));
    setBusy(true); setErr('');
    try {
      const body = { rating, comment, answers, ...(page?.open ? { name: who.name || undefined, phone: who.phone || undefined } : {}), ...human.fields() };
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (r.ok) setPage({ ...page!, state: 'answered', reviewUrl: b.reviewUrl });
      else { setErr(r.status === 429 ? t('Too many tries. Please wait a minute.') : b.message ?? t('Could not send. Please try again.')); human.reset(); }
    } catch { setErr(t('Could not send. Please try again.')); human.reset(); }
    setBusy(false);
  };

  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      {page && <p className="mb-3 text-center text-lg font-bold">{page.organization}</p>}
      {!page ? <Card>{err ? <p role="alert">{err}</p> : <p className="text-muted-foreground">{t('Loading…')}</p>}</Card>
        : page.state === 'expired' ? <Card><p>{t('This link is no longer open.')}</p></Card>
        : page.state === 'answered' ? <Card><div className="py-6 text-center" role="status"><div className="text-4xl text-ok">✓</div><p className="mt-2 text-lg">{page.thanks || t('Thank you for your answer')}</p>{page.reviewUrl && <p className="mt-4"><a className="btn outline" href={page.reviewUrl} rel="noreferrer">{t('Also write it on Google')}</a></p>}</div></Card>
        : (
          <Card>
            <form className="flex flex-col gap-5" onSubmit={send}>
              {page.intro && <p className="m-0 text-sm text-muted-foreground">{page.intro}</p>}
              <div className="space-y-2 text-center"><h1 className="text-xl font-bold">{page.question}</h1><div className="flex justify-center"><Stars value={rating} onPick={setRating} label={page.question} /></div></div>
              {page.questions?.map((q) => <Question key={q.id} q={q} value={answers[q.id]} set={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />)}
              <Field label={t('Anything you want to tell us? (optional)')}><textarea className="input" rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              {page.open && <div className="grid gap-3 sm:grid-cols-2"><Field label={t('Your name (optional)')}><Input maxLength={120} autoComplete="name" value={who.name} onChange={(e) => setWho({ ...who, name: e.target.value })} /></Field><Field label={t('Mobile (optional)')}><Input type="tel" maxLength={20} autoComplete="tel" value={who.phone} onChange={(e) => setWho({ ...who, phone: e.target.value })} /></Field></div>}
              <HumanCheck check={human} />
              <Message kind="error">{err}</Message>
              <Button type="submit" className="w-full" disabled={busy || !human.ready}>{busy ? t('Sending…') : t('Send')}</Button>
            </form>
          </Card>
        )}
    </main>
  );
}
