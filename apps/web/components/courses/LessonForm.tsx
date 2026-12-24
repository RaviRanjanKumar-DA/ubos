'use client';

import { useState } from 'react';
import { COURSE_LIMITS, LESSON_KINDS, VIDEO_SOURCES, type LessonKind } from '@ubos/shared';
import { api, apiUpload } from '@/lib/api';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { uploadVideo, VIDEO_FILES } from '@/lib/video-upload';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import type { CourseData, LessonData } from './types';

/** Adds or changes one lesson: a video (new, or one already in Class videos), reading, or a PDF or picture. */
export function LessonForm({ course: c, path, chapterId, lesson, onClose, onSaved }: { course: CourseData; path: string; chapterId: string; lesson: LessonData | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: (lesson?.kind ?? 'video') as LessonKind, title: lesson?.title ?? '', body: lesson?.body ?? '', openDay: String((lesson?.openDay ?? 0) + 1), from: c.spareVideos.length && !lesson ? 'spare' : lesson ? 'keep' : 'youtube', videoId: c.spareVideos[0]?.id ?? '', url: '' });
  // Kept between tries, so a failed upload does not leave a second video or lesson behind.
  const [made, setMade] = useState<{ video?: string; lesson?: string }>({ lesson: lesson?.id, video: lesson?.gap === 'upload' ? lesson.video?.id : undefined });
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const resume = lesson?.gap === 'upload';
  const needsFile = f.kind === 'video' && (f.from === 'upload' || resume);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (needsFile && !file && !resume) return setErr(t('Choose the video file'));
    if (f.kind === 'file' && file && file.size > COURSE_LIMITS.fileBytes) return setErr(t('Choose a file under 20 MB'));
    setBusy(true);
    try {
      const openDay = c.pace === 'days' ? Number(f.openDay) - 1 : undefined;
      let video = made.video;
      if (f.kind === 'video' && !video && !lesson) {
        video = f.from === 'spare' ? f.videoId : (await api<{ id: string }>('/api/v1/videos', { method: 'POST', body: { packageId: c.packageId, title: f.title, source: f.from, url: f.from === 'upload' ? null : f.url } })).id;
        if (f.from !== 'spare') setMade((m) => ({ ...m, video }));
      }
      let id = made.lesson;
      if (id) await api(`${path}/lessons/${id}`, { method: 'PATCH', body: { title: f.title, body: f.body, ...(openDay === undefined ? {} : { openDay }) } });
      else { id = (await api<{ id: string }>(`${path}/lessons`, { method: 'POST', body: { chapterId, kind: f.kind, title: f.title, body: f.body, ...(video ? { videoId: video } : {}), ...(openDay === undefined ? {} : { openDay }) } })).id; setMade({ lesson: id, video }); }
      if (needsFile && file) { setPct(0); await uploadVideo(video!, file, setPct); }
      if (f.kind === 'file' && file) await apiUpload(`${path}/lessons/${id}/file?name=${encodeURIComponent(file.name)}`, file);
      onSaved();
    } catch (x) { setErr(errorText(x)); setPct(null); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <form className="modal modal-wide flex flex-col gap-3" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2 className="m-0">{lesson ? t('Edit lesson') : t('Add a lesson')}</h2>
        <Message kind="error">{err}</Message>
        <div className="grid gap-3 md:grid-cols-2">
          {!lesson && <Field label={t('Kind of lesson')}><Select value={f.kind} disabled={!!made.lesson} options={Object.entries(LESSON_KINDS).map(([k, l]) => [k, t(l)])} onChange={(e) => { setF({ ...f, kind: e.target.value as LessonKind }); setFile(null); }} /></Field>}
          {f.kind === 'video' && !lesson && <Field label={t('Video from')}><Select value={f.from} disabled={!!made.video} options={[...(c.spareVideos.length ? [['spare', t('Class videos of this course')] as [string, string]] : []), ...Object.entries(VIDEO_SOURCES).map(([k, l]) => [k, t(l)] as [string, string])]} onChange={(e) => { setF({ ...f, from: e.target.value }); setFile(null); }} /></Field>}
          {f.kind === 'video' && !lesson && f.from === 'spare' && <Field label={t('Video')} className="md:col-span-2"><Select value={f.videoId} options={c.spareVideos.map((v) => [v.id, v.title])} onChange={(e) => setF({ ...f, videoId: e.target.value })} /></Field>}
          {f.kind === 'video' && !lesson && !['spare', 'upload'].includes(f.from) && <Field label={t('Video address')} className="md:col-span-2"><Input type="url" required maxLength={1000} disabled={!!made.video} placeholder={f.from === 'youtube' ? 'https://youtu.be/…' : 'https://…'} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>}
          {needsFile && <Field label={resume ? t('Choose the same video file to finish the upload') : t('Video file (MP4, WebM or MOV, up to 2 GB)')} className="md:col-span-2"><Input type="file" accept={VIDEO_FILES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
          <Field label={t('Title')} className="md:col-span-2"><Input required minLength={2} maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          {f.kind === 'file' && <Field label={lesson?.fileName ? t('Replace the file (PDF or picture, up to 20 MB)') : t('PDF or picture, up to 20 MB')} className="md:col-span-2"><Input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required={!lesson} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
          <Field label={f.kind === 'text' ? t('Text of the lesson') : t('Notes under it (optional)')} hint={t('Plain text. Links that start with https:// can be opened.')} className="md:col-span-2"><textarea className="input" rows={f.kind === 'text' ? 12 : 3} required={f.kind === 'text'} maxLength={COURSE_LIMITS.textMax} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          {c.pace === 'days' && <Field label={t('Opens on day')} hint={t('Day 1 is the day the student gets access.')}><Input type="number" required min={1} max={1001} value={f.openDay} onChange={(e) => setF({ ...f, openDay: e.target.value })} /></Field>}
        </div>
        {pct !== null && <div className="ev-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /><b>{pct}%</b></div>}
        <div className="flex flex-wrap justify-end gap-2">
          {lesson?.fileName && <Button variant="ghost" className="mr-auto" onClick={() => downloadFile(`${path}/lessons/${lesson.id}/file`, lesson.fileName!).catch((x) => setErr(errorText(x)))}>{t('Download the file')}</Button>}
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" disabled={busy}>{pct !== null ? t('Uploading…') : busy ? t('Saving…') : t('Save')}</Button>
        </div>
      </form>
    </div>
  );
}
