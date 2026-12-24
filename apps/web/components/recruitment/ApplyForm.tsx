'use client';

import { useEffect, useState } from 'react';
import { RECRUIT, type JobQuestion } from '@ubos/shared';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { language, setLanguage, t } from '@/lib/i18n';
import { PUBLIC_API } from '@/lib/public-api';
import { RESUME_TYPES } from './AddCandidate';

const EMPTY = { name: '', mobile: '', email: '', city: '', years: '', payNow: '', payWanted: '', noticeDays: '', message: '' };

/** The form a stranger applies with. The details go first, the file right after, so a bad file never costs the application. */
export function ApplyForm({ org, slug, organization, keepMonths, questions }: { org: string; slug: string; organization: string; keepMonths: number; questions: JobQuestion[] }) {
  const base = `${PUBLIC_API}/public/jobs/${encodeURIComponent(org)}`, human = useHumanCheck();
  const [f, setF] = useState(EMPTY), [answers, setAnswers] = useState<Record<string, string>>({}), [file, setFile] = useState<File | null>(null), [agree, setAgree] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<'' | 'all' | 'no-file'>(''), [, redraw] = useState('');
  useEffect(() => { if (navigator.language.toLowerCase().startsWith('hi')) { setLanguage('hi'); redraw(language()); } }, []);
  const put = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (file && file.size > RECRUIT.resumeBytes) return setErr(t('Choose a file under 5 MB'));
    setBusy(true); setErr('');
    try {
      const num = (v: string) => (v.trim() ? Number(v) : null);
      const r = await fetch(`${base}/${slug}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, years: num(f.years), noticeDays: num(f.noticeDays), answers, consent: agree, ...human.fields() }) }), b = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(r.status === 429 ? t('Too many tries. Please wait a minute.') : b.message ? t(b.message) : t('Could not send. Please try again.')); human.reset(); setBusy(false); return; }
      const sent = !file || await fetch(`${base}/resume?${new URLSearchParams({ token: b.upload, name: file.name })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([file], { type: 'application/octet-stream' }) }).then((x) => x.ok, () => false);
      setDone(sent ? 'all' : 'no-file');
    } catch { setErr(t('Could not send. Please try again.')); human.reset(); }
    setBusy(false);
  };
  if (done) return (
    <Card title={t('Thank you, your application has arrived.')} className="mt-6">
      <p className="mt-0" role="status">{t('{name} will read it and contact you. If you had applied for this job before, your first application counts.', { name: organization })}</p>
      {done === 'no-file' && <Message kind="error">{t('Your file could not be read, so please bring your résumé along or send it by email. A PDF, Word file or photo works.')}</Message>}
    </Card>
  );
  return (
    <Card title={t('Apply')} className="mt-6">
      <form onSubmit={send} className="grid gap-3 sm:grid-cols-2">
        <Field label={`${t('Your name')} *`}><Input required minLength={2} maxLength={120} autoComplete="name" value={f.name} onChange={put('name')} /></Field>
        <Field label={`${t('Mobile number')} *`}><Input required type="tel" maxLength={20} autoComplete="tel" value={f.mobile} onChange={put('mobile')} /></Field>
        <Field label={`${t('Email')} *`}><Input required type="email" maxLength={160} autoComplete="email" value={f.email} onChange={put('email')} /></Field>
        <Field label={t('City')}><Input maxLength={80} value={f.city} onChange={put('city')} /></Field>
        <Field label={t('Experience (years)')}><Input type="number" min={0} max={60} step="0.5" value={f.years} onChange={put('years')} /></Field>
        <Field label={t('Can join in (days)')}><Input type="number" min={0} max={365} value={f.noticeDays} onChange={put('noticeDays')} /></Field>
        <Field label={t('Present pay')}><Input maxLength={40} value={f.payNow} onChange={put('payNow')} /></Field>
        <Field label={t('Expected pay')}><Input maxLength={40} value={f.payWanted} onChange={put('payWanted')} /></Field>
        {questions.map((q) => (
          <div key={q.id} className="sm:col-span-2">
            {q.type === 'text' ? <Field label={`${q.label}${q.required ? ' *' : ''}`}><textarea className="input" rows={2} maxLength={1000} required={q.required} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} /></Field>
              : <fieldset className="m-0 border-0 p-0"><legend className="mb-1 p-0 text-sm font-medium">{q.label}{q.required && ' *'}</legend><div className="flex gap-5">{['Yes', 'No'].map((v) => <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name={q.id} required={q.required} checked={answers[q.id] === v} onChange={() => setAnswers({ ...answers, [q.id]: v })} />{t(v)}</label>)}</div></fieldset>}
          </div>
        ))}
        <Field label={t('Something you want to tell us')} className="sm:col-span-2"><textarea className="input" rows={3} maxLength={2000} value={f.message} onChange={put('message')} /></Field>
        <Field label={t('Résumé')} hint={t('PDF, Word file or photo, at most 5 MB')} className="sm:col-span-2"><input className="input" type="file" accept={RESUME_TYPES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" required className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>{t('{name} may keep my details to decide on this job, at most {n} months if I am not hired. I can ask to have them deleted at any time.', { name: organization, n: keepMonths })}</span></label>
        <div className="sm:col-span-2"><HumanCheck check={human} /><Message kind="error">{err}</Message><Button type="submit" disabled={busy || !human.ready}>{busy ? t('Sending…') : t('Send my application')}</Button></div>
      </form>
    </Card>
  );
}
