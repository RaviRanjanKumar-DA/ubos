'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { textPieces, type TrainingState } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { Player, type Play, openVideo } from './PortalVideos';

interface LessonRow { id: string; title: string; kind: string; durationSec: number | null; seen: boolean; open: boolean; done: boolean; opensAt?: string | null; needs?: string | null }
export interface StudentCourse { id: string; name: string; about: string; accessUntil: string | null; done: number; of: number; percent: number; finished: boolean; /** Only for staff in training. */ dueOn?: string | null; state?: TrainingState; chapters: { id: string; title: string; lessons: LessonRow[] }[] }
interface Lesson { id: string; title: string; kind: string; body: string; videoId: string | null; fileName: string | null; fileType: string | null; done: boolean }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const fail = (e: unknown) => (e instanceof Error ? e.message : 'Failed');
const about = (l: LessonRow) => [l.kind === 'video' ? t('Video') : l.kind === 'text' ? t('Reading') : t('File'), l.durationSec ? t('{n} min', { n: Math.max(1, Math.round(l.durationSec / 60)) }) : '', l.done ? t('Finished') : l.open ? (l.seen ? t('Started') : t('Ready')) : l.opensAt ? t('Opens on {d}', { d: day(l.opensAt) }) : t('Opens after the lesson before it')].filter(Boolean).join(' · ');

/** Customer portal: the student's courses, chapter by chapter. The server decides what is open; this only shows it. */
export function PortalCourses({ org, courses, reload }: { org: string; courses: StudentCourse[]; reload: () => Promise<void> }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<{ course: string; lesson: Lesson; play: (Play & { id: string }) | null } | null>(null);
  const show = async (course: string, id: string) => {
    setErr(''); setBusy(id);
    try {
      const lesson = await portalApi<Lesson>(org, `/courses/${course}/lessons/${id}`);
      const play = lesson.videoId ? { ...(await openVideo(org, lesson.videoId)), id: lesson.videoId, title: lesson.title, description: null } : null;
      if (play?.kind === 'link') window.open(play.src, '_blank', 'noopener');
      setOpen({ course, lesson, play });
    } catch (e) { setErr(fail(e)); }
    setBusy('');
  };
  const close = () => { setOpen(null); reload(); };
  const all = courses.find((c) => c.id === open?.course)?.chapters.flatMap((c) => c.lessons) ?? [];
  return (
    <div className="flex flex-col gap-6">
      {err && <div className="error m-0">{err}</div>}
      {courses.map((c) => {
        const next = c.chapters.flatMap((x) => x.lessons).find((l) => l.open && !l.done);
        return (
          <section key={c.id}>
            <h3 className="portal-h2">{c.name}</h3>
            {c.about && <p className="m-0 mb-2 text-sm whitespace-pre-wrap">{c.about}</p>}
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="ev-bar-mini min-w-32 flex-1" role="progressbar" aria-label={t('Progress in {name}', { name: c.name })} aria-valuenow={c.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${c.percent}%` }} /></span>
              <span className="small muted">{c.finished ? t('Course finished') : c.state ? t('{done} of {of} lessons and tests finished', { done: c.done, of: c.of }) : t('{done} of {of} lessons finished', { done: c.done, of: c.of })}{c.accessUntil ? ` · ${t('until {d}', { d: day(c.accessUntil) })}` : ''}</span>
              {c.dueOn && !c.finished && <span className={`badge ${c.state === 'late' ? 'bad' : 'grey'}`}>{c.state === 'late' ? t('Late, last day was {d}', { d: day(c.dueOn) }) : t('Last day: {d}', { d: day(c.dueOn) })}</span>}
              {next && <button className="btn sm" disabled={!!busy} onClick={() => show(c.id, next.id)}>{c.done || next.seen ? t('Continue') : t('Start')}</button>}
              {!next && c.state && !c.finished && c.done >= c.chapters.flatMap((x) => x.lessons).length && <Link className="btn sm" href="/app/training?tab=tests">{t('Go to the test')}</Link>}
            </div>
            {c.chapters.map((ch) => (
              <div key={ch.id} className="mb-4">
                <h4 className="m-0 mb-1 text-sm">{ch.title}</h4>
                <ul className="portal-list">
                  {ch.lessons.map((l) => (
                    <li key={l.id}>
                      <div className="portal-li-main"><b className={l.open ? '' : 'text-muted-foreground'}>{l.title}</b><span className="small muted">{about(l)}</span></div>
                      <div className="portal-li-act">{l.open && <button className="btn sm outline" disabled={!!busy} aria-label={t('Open {name}', { name: l.title })} onClick={() => show(c.id, l.id)}>{busy === l.id ? t('Opening…') : t('Open')}</button>}</div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
      {open?.play && <Player org={org} p={open.play} onClose={close}>{open.lesson.body && <LessonText text={open.lesson.body} />}</Player>}
      {open && !open.play && <Reading key={open.lesson.id} org={org} course={open.course} lesson={open.lesson} onClose={close} onDone={reload} next={all[all.findIndex((l) => l.id === open.lesson.id) + 1]} onNext={(id) => show(open.course, id)} />}
    </div>
  );
}

/** Plain text with https links; never drawn as HTML. */
export function LessonText({ text }: { text: string }) {
  return <div className="max-w-prose text-base leading-relaxed break-words whitespace-pre-wrap">{textPieces(text).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a> : p.text))}</div>;
}

/** A text or file lesson. A picture shows here; a PDF opens in its own tab, where phones can read it. */
function Reading({ org, course, lesson, next, onClose, onDone, onNext }: { org: string; course: string; lesson: Lesson; next?: LessonRow; onClose: () => void; onDone: () => Promise<void>; onNext: (id: string) => void }) {
  const [done, setDone] = useState(lesson.done);
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  const base = `/courses/${course}/lessons/${lesson.id}`;
  useEffect(() => {
    if (lesson.kind !== 'file') return;
    let made = '', gone = false;
    portalApi<Blob>(org, `${base}/file`, { blob: true }).then((b) => { if (gone) return; made = URL.createObjectURL(b); setUrl(made); }).catch((e) => setErr(fail(e)));
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [org, base, lesson.kind]);
  const finish = () => portalApi(org, `${base}/done`, { method: 'POST' }).then(onDone).then(() => setDone(true)).catch((e) => setErr(fail(e)));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-label={lesson.title} onClick={(e) => e.stopPropagation()}>
        <h2>{lesson.title}</h2>
        {err && <div className="error">{err}</div>}
        {lesson.kind === 'file' && (!url ? !err && <p className="muted">{t('Loading…')}</p> : lesson.fileType === 'application/pdf'
          ? <p><a className="btn" href={url} target="_blank" rel="noopener">{t('Open the PDF')}</a> <span className="small muted">{lesson.fileName}</span></p>
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={url} alt={lesson.fileName ?? lesson.title} className="mb-3 h-auto max-w-full rounded" />)}
        {lesson.body && <LessonText text={lesson.body} />}
        <div className="row end mt-4">
          {done ? <span className="badge ok">{t('Finished')}</span> : <button className="btn" onClick={finish}>{t('I have finished this')}</button>}
          {done && next?.open && <button className="btn" onClick={() => onNext(next.id)}>{t('Next lesson')}</button>}
          <button className="btn ghost" onClick={onClose}>{t('Close')}</button>
        </div>
      </div>
    </div>
  );
}
