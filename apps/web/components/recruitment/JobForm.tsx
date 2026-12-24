'use client';

import { useState } from 'react';
import { JOB_PLACES, JOB_TYPES, RECRUIT, type JobQuestion } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { fromPaise, recruit, toPaise, type Job, type RecruitHome } from '@/lib/recruitment';

const num = (v: string) => (v.trim() ? Number(v) : null);
const words = (o: Record<string, string>) => Object.entries(o).map(([k, l]) => [k, t(l)] as [string, string]);

/** Writes one job opening, new or existing. */
export function JobForm({ job, home, onSaved }: { job?: Job; home: RecruitHome; onSaved: (id: string) => void }) {
  const [f, setF] = useState({
    title: job?.title ?? '', description: job?.description ?? '', departmentId: job?.departmentId ?? '', employmentType: job?.employmentType ?? 'full_time', place: job?.place ?? 'office', city: job?.city ?? '', openings: String(job?.openings ?? 1),
    yearsMin: job?.yearsMin?.toString() ?? '', yearsMax: job?.yearsMax?.toString() ?? '', skills: job?.skills.join(', ') ?? '', payMin: fromPaise(job?.payMinPaise ?? null), payMax: fromPaise(job?.payMaxPaise ?? null), payPer: job?.payPer ?? 'month', showPay: job?.showPay ?? true, closesOn: job?.closesOn ?? '',
  });
  const [questions, setQuestions] = useState<JobQuestion[]>(job?.questions ?? []), [notes, setNotes] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState('');
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); setErr(''); try { await fn(); } catch (e) { setErr(errorText(e)); } setBusy(''); };
  const facts = () => ({ title: f.title, employmentType: f.employmentType, place: f.place, city: f.city || null, yearsMin: num(f.yearsMin), yearsMax: num(f.yearsMax) });
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run('save', async () => {
      const r = await recruit<{ id: string }>(job ? `/jobs/${job.id}` : '/jobs', job ? 'PUT' : 'POST', { ...facts(), description: f.description, departmentId: f.departmentId || null, openings: Number(f.openings), skills: f.skills.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12), payMinPaise: toPaise(f.payMin), payMaxPaise: toPaise(f.payMax), payPer: f.payPer, showPay: f.showPay, closesOn: f.closesOn || null, questions });
      onSaved(r.id);
    });
  };
  const write = () => run('ai', async () => { const r = await recruit<{ description: string; skills: string[] }>('/jobs/describe', 'POST', { ...facts(), notes }); setF({ ...f, description: r.description, skills: r.skills.join(', ') }); });
  const ask = (i: number, q: Partial<JobQuestion>) => setQuestions(questions.map((x, n) => (n === i ? { ...x, ...q } : x)));
  return (
    <form onSubmit={save} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind="error">{err}</Message>
      <Card title={t('The job')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Job title')} className="sm:col-span-2"><Input required minLength={3} maxLength={120} value={f.title} onChange={put('title')} placeholder={t('For example: Sales executive')} /></Field>
          <Field label={t('Kind of employment')}><Select value={f.employmentType} onChange={put('employmentType')} options={words(JOB_TYPES)} /></Field>
          <Field label={t('Where the work is')}><Select value={f.place} onChange={put('place')} options={words(JOB_PLACES)} /></Field>
          <Field label={f.place === 'home' ? t('City (if you want)') : t('City')}><Input maxLength={80} value={f.city} onChange={put('city')} /></Field>
          <Field label={t('How many people')}><Input type="number" min={1} max={500} required value={f.openings} onChange={put('openings')} /></Field>
          <Field label={t('Experience from (years)')}><Input type="number" min={0} max={50} value={f.yearsMin} onChange={put('yearsMin')} /></Field>
          <Field label={t('Experience up to (years)')}><Input type="number" min={0} max={50} value={f.yearsMax} onChange={put('yearsMax')} /></Field>
          <Field label={t('Pay from (₹)')}><Input inputMode="decimal" pattern="[0-9,.]*" value={f.payMin} onChange={put('payMin')} /></Field>
          <Field label={t('Pay up to (₹)')}><Input inputMode="decimal" pattern="[0-9,.]*" value={f.payMax} onChange={put('payMax')} /></Field>
          <Field label={t('Pay is per')}><Select value={f.payPer} onChange={put('payPer')} options={[['month', t('Month')], ['year', t('Year')]]} /></Field>
          <Field label={t('Last day to apply')} hint={t('The page closes by itself after this day.')}><Input type="date" value={f.closesOn} onChange={put('closesOn')} /></Field>
          {!!home.departments.length && <Field label={t('Department')}><Select value={f.departmentId} onChange={put('departmentId')} options={[['', '—'], ...home.departments.map((d) => [d.id, d.name] as [string, string])]} /></Field>}
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.showPay} onChange={(e) => setF({ ...f, showPay: e.target.checked })} />{t('Show the pay on the page')}</label>
        </div>
      </Card>
      <Card title={t('What the work is')}>
        {home.aiOn && (
          <div className="mb-3 flex flex-col gap-2 rounded-md bg-secondary p-3">
            <Field label={t('Notes for the AI')} hint={t('What the person will do, what matters to you. AI writes a first text, you check it.')}><textarea className="input" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            <div><Button size="sm" variant="outline" disabled={!!busy || f.title.trim().length < 3} onClick={() => void write()}>{busy === 'ai' ? t('Writing…') : t('Write it with AI')}</Button></div>
          </div>
        )}
        <Field label={t('Description')} hint={t('Name the work, not the person: age, gender, religion or marital status do not belong here.')}><textarea className="input" rows={10} maxLength={6000} value={f.description} onChange={put('description')} /></Field>
        <Field label={t('Skills, separated by commas')} className="mt-3"><Input value={f.skills} onChange={put('skills')} /></Field>
      </Card>
      <Card title={t('Questions for the applicant')} actions={questions.length < RECRUIT.questions && <Button size="sm" variant="outline" onClick={() => setQuestions([...questions, { id: `q${Date.now().toString(36)}`, type: 'text', label: '', required: false }])}>{t('Add a question')}</Button>}>
        {!questions.length && <p className="m-0 text-sm text-muted-foreground">{t('Name, mobile, email, experience, expected pay and résumé are always asked. Add up to 5 questions of your own.')}</p>}
        <div className="flex flex-col gap-3">
          {questions.map((q, i) => (
            <div key={q.id} className="flex flex-wrap items-center gap-2">
              <Input aria-label={t('Question')} required minLength={2} maxLength={200} className="min-w-0 flex-1 basis-60" value={q.label} onChange={(e) => ask(i, { label: e.target.value })} placeholder={t('For example: Do you have a two-wheeler?')} />
              <div className="w-32"><Select aria-label={t('Kind of answer')} value={q.type} onChange={(e) => ask(i, { type: e.target.value as JobQuestion['type'] })} options={[['text', t('Text')], ['yesno', t('Yes or no')]]} /></div>
              <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={q.required} onChange={(e) => ask(i, { required: e.target.checked })} />{t('Must be answered')}</label>
              <Button size="sm" variant="ghost" onClick={() => setQuestions(questions.filter((x) => x.id !== q.id))}>{t('Remove')}</Button>
            </div>
          ))}
        </div>
      </Card>
      <div><Button type="submit" disabled={!!busy}>{busy === 'save' ? t('Saving…') : t('Save the job')}</Button></div>
    </form>
  );
}
