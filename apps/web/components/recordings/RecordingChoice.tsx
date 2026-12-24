'use client';

import { t } from '@/lib/i18n';
import type { Course } from './RecordingRow';

/** On an online event: which course its Zoom recording goes into. */
export function RecordingChoice({ courses, connected, course, review, onChange }: { courses: { value: Course['id']; label: string }[]; connected: boolean; course: string; review: boolean; onChange: (course: string, review: boolean) => void }) {
  return (
    <div className="field">
      <label htmlFor="ed-rec">{t('Zoom recording goes into the course')}</label>
      <select id="ed-rec" className="input" value={course} onChange={(e) => onChange(e.target.value, review)}><option value="">{t('Not into a course')}</option>{courses.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
      {course && <label className="flex items-start gap-2 pt-1 text-sm"><input type="checkbox" className="mt-1" checked={review} onChange={(e) => onChange(course, e.target.checked)} />{t('I want to check each recording before students see it')}</label>}
      {course && !connected && <span className="small ev-warn">{t('Connect Zoom first: Integrations → Zoom.')}</span>}
      <span className="small muted">{t('The registration page and the ticket say that the class is recorded.')}</span>
    </div>
  );
}
