'use client';

import { useState } from 'react';
import { ASSESSMENT_KINDS, NEGATIVE_MARKS, SHOW_ANSWERS } from '@ubos/shared';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { Button, Card, Field, Input, Select } from '@/components/ui';
import type { Run, TestData } from './types';

/** An India-time value of a datetime-local field, and back. */
const toField = (d: string | null) => (d ? new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 16) : '');
const fromField = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : null);

export function TestSettings({ test: a, path, run }: { test: TestData; path: string; run: Run }) {
  const [f, setF] = useState({ title: a.title, kind: a.kind, instructions: a.instructions, minutes: a.minutes ? String(a.minutes) : '', attempts: String(a.attempts), passPct: String(a.passPct), negativePct: String(a.negativePct), shuffle: a.shuffle, showAnswers: a.showAnswers, opensAt: toField(a.opensAt), closesAt: toField(a.closesAt) });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    await run(() => api(path, { method: 'PATCH', body: { ...f, minutes: f.minutes ? Number(f.minutes) : null, attempts: Number(f.attempts), passPct: Number(f.passPct), negativePct: Number(f.negativePct), opensAt: fromField(f.opensAt), closesAt: fromField(f.closesAt) } }), t('Saved.'));
    setBusy(false);
  };
  return (
    <Card>
      <form className="flex max-w-4xl flex-col gap-4" onSubmit={save}>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label={t('Title')} className="md:col-span-2"><Input required minLength={2} maxLength={160} value={f.title} onChange={set('title')} /></Field>
          <Field label={t('Kind')}><Select value={f.kind} options={Object.entries(ASSESSMENT_KINDS).map(([k, l]) => [k, t(l)])} onChange={set('kind')} /></Field>
          <Field label={t('Time limit in minutes')} hint={t('Empty = no limit')}><Input type="number" min={1} max={600} value={f.minutes} onChange={set('minutes')} /></Field>
          <Field label={t('Opens (India time)')} hint={t('Empty = at once')}><Input type="datetime-local" value={f.opensAt} onChange={set('opensAt')} /></Field>
          <Field label={t('Last time to hand in (India time)')} hint={t('Empty = no last date')}><Input type="datetime-local" value={f.closesAt} onChange={set('closesAt')} /></Field>
          <Field label={t('How many tries')} hint={t('0 = as many as they like')}><Input type="number" required min={0} max={50} value={f.attempts} onChange={set('attempts')} /></Field>
          <Field label={t('Pass at (%)')}><Input type="number" required min={0} max={100} value={f.passPct} onChange={set('passPct')} /></Field>
          <Field label={t('Taken away for a wrong choice')}><Select value={f.negativePct} options={Object.entries(NEGATIVE_MARKS).map(([k, l]) => [k, t(l)])} onChange={set('negativePct')} /></Field>
          <Field label={t('What the student sees after it is checked')} hint={f.showAnswers === 'after' ? t('Right answers show after the last try.') : f.showAnswers === 'closed' ? t('Needs a last time to hand in.') : undefined} className="md:col-span-2"><Select value={f.showAnswers} options={Object.entries(SHOW_ANSWERS).map(([k, l]) => [k, t(l)])} onChange={set('showAnswers')} /></Field>
        </div>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={f.shuffle} onChange={(e) => setF({ ...f, shuffle: e.target.checked })} />{t('Mix the order of questions and choices for each student')}</label>
        <Field label={t('Instructions for students')}><textarea className="input" rows={4} maxLength={5000} value={f.instructions} onChange={set('instructions')} /></Field>
        <div><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button></div>
      </form>
    </Card>
  );
}
