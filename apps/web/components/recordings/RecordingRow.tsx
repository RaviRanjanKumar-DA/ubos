'use client';

import { useState } from 'react';
import { RECORDING_STATUSES, type RecordingStatus } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { SafeVideo } from '@/components/video/SafeVideo';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Field, Input, Message, Select } from '@/components/ui';

export interface Recording { id: string; title: string; topic: string; meeting: string; status: RecordingStatus; packageId: string | null; videoId: string | null; startedAt: string; durationSec: number; percent: number | null; error: string | null; nextAttemptAt: string | null }
export interface Course { id: string; name: string }
const TONE: Record<RecordingStatus, 'grey' | 'warn' | 'brand' | 'ok' | 'bad'> = { unmatched: 'grey', waiting: 'brand', copying: 'brand', review: 'warn', ready: 'ok', failed: 'bad', skipped: 'grey' };

/** One recorded class: where it is on its way into the course, and what a person can do about it. */
export function RecordingRow({ r, courses, onChange }: { r: Recording; courses: Course[]; onChange: () => void }) {
  const [course, setCourse] = useState(r.packageId ?? courses[0]?.id ?? '');
  const [title, setTitle] = useState(r.title);
  const [video, setVideo] = useState<{ src: string; mark: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body?: unknown) => {
    setBusy(true); setErr('');
    try { await api(`/api/v1/recordings/${r.id}/${path}`, { method: 'POST', body: body ?? {} }); onChange(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not save')); }
    setBusy(false);
  };
  const watch = async () => {
    setErr('');
    try { setVideo(await api<{ src: string; mark: string | null }>(`/api/v1/videos/${r.videoId}/preview`, { method: 'POST' })); }
    catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not play the video')); }
  };
  const canPlace = ['unmatched', 'skipped', 'failed'].includes(r.status) && !!courses.length;
  const canSkip = ['unmatched', 'waiting', 'copying', 'failed'].includes(r.status);
  const leaveOut = async () => { if (await askConfirm(t('Leave this recording out? Students will not see it. It stays on Zoom.'), t('Leave out'))) act('skip'); };
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60 text-sm">
          <b className="break-words">{r.title}</b>
          <span className="block text-xs text-muted-foreground">{istWhen(r.startedAt)} · {t('{n} min', { n: Math.max(1, Math.round(r.durationSec / 60)) })} · {t('Zoom meeting')} {r.meeting}{r.packageId ? ` · ${courses.find((c) => c.id === r.packageId)?.name ?? t('Course')}` : ''}</span>
          {r.error && <span className="block text-xs text-destructive">{t(r.error)}{r.nextAttemptAt ? ` · ${t('Tried again on {when}', { when: istWhen(r.nextAttemptAt) })}` : ''}</span>}
        </div>
        <Badge tone={TONE[r.status]}>{t(RECORDING_STATUSES[r.status])}{r.percent !== null ? ` ${r.percent}%` : ''}</Badge>
      </div>
      {r.status === 'review' && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('Title students see')} className="min-w-0 flex-1 basis-60"><Input maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Button size="sm" variant="outline" onClick={watch}>{t('Watch')}</Button>
          <Button size="sm" disabled={busy || title.trim().length < 2} onClick={() => act('publish', { title })}>{t('Show to students')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={leaveOut}>{t('Leave out')}</Button>
        </div>
      )}
      {(canPlace || canSkip) && (
        <div className="flex flex-wrap items-center gap-2">
          {canPlace && <><Select className="max-w-64" aria-label={t('Course')} value={course} options={courses.map((c) => [c.id, c.name])} onChange={(e) => setCourse(e.target.value)} /><Button size="sm" variant="outline" disabled={busy} onClick={() => act('assign', { packageId: course })}>{t('Put in this course')}</Button></>}
          {(r.status === 'failed' || r.nextAttemptAt) && r.packageId && <Button size="sm" variant="outline" disabled={busy} onClick={() => act('retry')}>{t('Try again now')}</Button>}
          {canSkip && <Button size="sm" variant="ghost" disabled={busy} onClick={leaveOut}>{t('Leave out')}</Button>}
        </div>
      )}
      <Message kind="error">{err}</Message>
      {video && <SafeVideo kind="file" title={r.title} {...video} />}
    </li>
  );
}
