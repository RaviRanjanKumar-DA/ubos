'use client';

import { useState } from 'react';
import { MAX_QUESTIONS, QUESTION_TYPES, type QuestionType, type SurveyQuestion } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';

export interface SurveyData {
  name: string; question: string; intro: string | null; thanks: string | null; questions: SurveyQuestion[]; isActive: boolean;
  onTicketResolved: boolean; onProcessCompleted: boolean; delayHours: number; lowRating: number; openLink: boolean;
}
export const newSurvey = (): SurveyData => ({
  name: t('Customer rating'), question: t('How was your experience with us?'), intro: null, thanks: null, questions: [], isActive: true,
  onTicketResolved: false, onProcessCompleted: false, delayHours: 0, lowRating: 2, openLink: false,
});
const DELAYS: [string, string][] = [['0', 'Right away'], ['2', 'After 2 hours'], ['24', 'After 1 day'], ['72', 'After 3 days'], ['168', 'After 7 days']];
const pick = (s: SurveyData): SurveyData => ({ name: s.name, question: s.question, intro: s.intro, thanks: s.thanks, questions: s.questions, isActive: s.isActive, onTicketResolved: s.onTicketResolved, onProcessCompleted: s.onProcessCompleted, delayHours: s.delayHours, lowRating: s.lowRating, openLink: s.openLink });

function Check({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) {
  return <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={on} onChange={(e) => set(e.target.checked)} /><span>{label}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span></label>;
}

function QuestionRow({ q, n, set, remove }: { q: SurveyQuestion; n: number; set: (q: SurveyQuestion) => void; remove: () => void }) {
  return (
    <div className="grid gap-2 border-0 border-t border-solid border-border pt-3 md:grid-cols-[1fr_220px_auto] md:items-end">
      <Field label={t('Question {n}', { n })}><Input required minLength={2} maxLength={200} value={q.label} onChange={(e) => set({ ...q, label: e.target.value })} /></Field>
      <Field label={t('Answer')}><Select value={q.type} options={Object.entries(QUESTION_TYPES).map(([k, l]) => [k, t(l)])} onChange={(e) => set({ ...q, type: e.target.value as QuestionType })} /></Field>
      <div className="flex items-center gap-3"><Check on={q.required} set={(required) => set({ ...q, required })} label={t('Must answer')} /><Button variant="ghost" size="sm" onClick={remove}>{t('Remove')}</Button></div>
      {q.type === 'choice' && <Field className="md:col-span-3" label={t('Choices, one per line')}><textarea className="input" rows={3} required value={(q.options ?? []).join('\n')} onChange={(e) => set({ ...q, options: e.target.value.split('\n').slice(0, 10) })} /></Field>}
    </div>
  );
}

/** Makes a survey (no id) or changes one. */
export function SurveyForm({ id, initial, onSaved, onCancel }: { id?: string; initial: SurveyData; onSaved: (id: string) => void; onCancel?: () => void }) {
  const [v, setV] = useState(() => pick(initial));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<SurveyData>) => setV((o) => ({ ...o, ...p }));
  const setQ = (i: number, q: SurveyQuestion) => set({ questions: v.questions.map((x, n) => (n === i ? q : x)) });
  const add = () => set({ questions: [...v.questions, { id: `q${Date.now().toString(36)}`, type: 'rating', label: '', required: false }] });

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = { ...v, intro: v.intro?.trim() || null, thanks: v.thanks?.trim() || null, questions: v.questions.map((q) => ({ ...q, options: q.type === 'choice' ? (q.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined })) };
    try {
      const r = await api<{ id?: string }>(id ? `/api/v1/surveys/${id}` : '/api/v1/surveys', { method: id ? 'PUT' : 'POST', body });
      onSaved(id ?? r.id!);
    } catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not save')); }
    setBusy(false);
  };

  return (
    <form className="space-y-4" onSubmit={save}>
      <Card title={t('Questions')}>
        <div className="space-y-3">
          <Field label={t('Name of the survey')} hint={t('Only your team sees this')}><Input required minLength={2} maxLength={80} value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label={t('Main question (answered with stars)')}><Input required minLength={3} maxLength={200} value={v.question} onChange={(e) => set({ question: e.target.value })} /></Field>
          <Field label={t('A line before the question (optional)')}><Input maxLength={500} value={v.intro ?? ''} onChange={(e) => set({ intro: e.target.value })} /></Field>
          {v.questions.map((q, i) => <QuestionRow key={q.id} q={q} n={i + 1} set={(x) => setQ(i, x)} remove={() => set({ questions: v.questions.filter((x) => x.id !== q.id) })} />)}
          {v.questions.length < MAX_QUESTIONS && <Button variant="outline" size="sm" onClick={add}>{t('Add a question')}</Button>}
          <Field label={t('Thank you message (optional)')}><Input maxLength={300} value={v.thanks ?? ''} placeholder={t('Thank you for your answer')} onChange={(e) => set({ thanks: e.target.value })} /></Field>
        </div>
      </Card>
      <Card title={t('When to ask')}>
        <div className="space-y-3">
          <Check on={v.onTicketResolved} set={(onTicketResolved) => set({ onTicketResolved })} label={t('When a ticket is resolved')} hint={t('The customer gets an email with the link')} />
          <Check on={v.onProcessCompleted} set={(onProcessCompleted) => set({ onProcessCompleted })} label={t('When an after-sale process is completed')} hint={t('The customer gets an email with the link')} />
          {(v.onTicketResolved || v.onProcessCompleted) && <Field className="max-w-60" label={t('Send the email')}><Select value={String(v.delayHours)} options={DELAYS.map(([k, l]) => [k, t(l)])} onChange={(e) => set({ delayHours: Number(e.target.value) })} /></Field>}
          <Check on={v.openLink} set={(openLink) => set({ openLink })} label={t('Open link and QR code')} hint={t('Anyone with it can answer. Print the QR for your counter or bill.')} />
          <Field className="max-w-60" label={t('Alert the team at')}><Select value={String(v.lowRating)} options={[1, 2, 3, 4].map((n) => [String(n), n === 1 ? t('1 star') : t('{n} stars or fewer', { n })])} onChange={(e) => set({ lowRating: Number(e.target.value) })} /></Field>
          {id && <Check on={v.isActive} set={(isActive) => set({ isActive })} label={t('Survey is on')} hint={t('When off, nobody new is asked and the open link is closed')} />}
        </div>
      </Card>
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : id ? t('Save') : t('Make the survey')}</Button>{onCancel && <Button variant="ghost" onClick={onCancel}>{t('Go back')}</Button>}</div>
    </form>
  );
}
