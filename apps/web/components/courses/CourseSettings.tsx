'use client';

import { useState } from 'react';
import { COURSE_PACES } from '@ubos/shared';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { Button, Card, Field, Input, Select } from '@/components/ui';
import type { CourseData, Run } from './types';

/** What students read about the course, and when its lessons open. */
export function CourseSettings({ course: c, path, run }: { course: CourseData; path: string; run: Run }) {
  const [f, setF] = useState({ about: c.about, pace: c.pace, paceCount: c.paceCount, paceEvery: c.paceEvery, inOrder: c.inOrder, emailNew: c.emailNew });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); await run(() => api(path, { method: 'PATCH', body: f }), t('Saved.')); setBusy(false); };
  const tick = (k: 'inOrder' | 'emailNew', label: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /><span>{label}<span className="block text-xs text-muted-foreground">{hint}</span></span></label>
  );
  return (
    <Card>
      <form className="flex max-w-3xl flex-col gap-4" onSubmit={save}>
        <Field label={t('How lessons open')}><Select value={f.pace} options={Object.entries(COURSE_PACES).map(([k, l]) => [k, t(l)])} onChange={(e) => setF({ ...f, pace: e.target.value })} /></Field>
        {f.pace === 'steady' && (
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={t('How many lessons at a time')}><Input type="number" required min={1} max={50} value={f.paceCount} onChange={(e) => setF({ ...f, paceCount: Number(e.target.value) })} /></Field>
            <Field label={t('Every how many days')} hint={t('1 = every day, 7 = every week')}><Input type="number" required min={1} max={90} value={f.paceEvery} onChange={(e) => setF({ ...f, paceEvery: Number(e.target.value) })} /></Field>
          </div>
        )}
        {f.pace === 'days' && <p className="m-0 text-sm text-muted-foreground">{t('Set the day in each lesson, with its edit button.')}</p>}
        {f.pace !== 'all' && <p className="m-0 text-sm text-muted-foreground">{t('Days are counted for each student from the day their access starts. New lessons open at midnight (India time).')}</p>}
        {tick('inOrder', t('One after the other'), t('The next lesson opens only when the student has finished the one before it.'))}
        {f.pace !== 'all' && tick('emailNew', t('Email students when new lessons open'), t('One email in the morning, only on days when something new opens.'))}
        <Field label={t('About the course (students see this)')}><textarea className="input" rows={4} maxLength={3000} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></Field>
        <div><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button></div>
      </form>
    </Card>
  );
}
