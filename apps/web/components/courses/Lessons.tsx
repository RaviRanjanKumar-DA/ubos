'use client';

import { useState } from 'react';
import { lessonDay } from '@ubos/shared';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { askConfirm, askText } from '@/components/Dialogs';
import { Icon } from '@/components/Icon';
import { Badge, Button, Card, Empty } from '@/components/ui';
import { LessonForm } from './LessonForm';
import type { ChapterData, CourseData, LessonData, Run } from './types';

const KIND = { video: 'play', text: 'list', file: 'download' } as const;
const GAP = { text: 'No text yet', file: 'No file yet', video: 'The video was removed', upload: 'Upload not finished' } as const;

/** Moves item `from` of a list to `to`. */
const shift = <T,>(list: T[], from: number, to: number) => { const next = [...list]; next.splice(to, 0, ...next.splice(from, 1)); return next; };

/** The chapters and lessons, with buttons and dragging to change their order. */
export function Lessons({ course: c, path, run }: { course: CourseData; path: string; run: Run }) {
  const [form, setForm] = useState<{ chapterId: string; lesson: LessonData | null } | null>(null);
  const [drag, setDrag] = useState<{ id: string; chapter: number; at: number } | null>(null);
  const ready = c.chapters.flatMap((ch) => ch.lessons).filter((l) => !l.gap);
  const opens = (l: LessonData) => (l.gap || c.pace === 'all' ? null : lessonDay(c, l, ready.findIndex((x) => x.id === l.id)));
  const save = (chapters: ChapterData[]) => run(() => api(`${path}/order`, { method: 'PUT', body: { chapters: chapters.map((ch) => ({ id: ch.id, lessons: ch.lessons.map((l) => l.id) })) } }));
  /** One step up or down; past the end of a chapter the lesson goes to the next one. */
  const step = (ci: number, li: number, by: 1 | -1) => {
    const inside = li + by >= 0 && li + by < c.chapters[ci].lessons.length;
    return inside ? put(ci, li, ci, li + by) : put(ci, li, ci + by, by < 0 ? c.chapters[ci - 1].lessons.length : 0);
  };
  const put = (ci: number, li: number, toChapter: number, at: number) => {
    const next = c.chapters.map((ch) => ({ ...ch, lessons: [...ch.lessons] }));
    const [l] = next[ci].lessons.splice(li, 1);
    next[toChapter].lessons.splice(at, 0, l);
    return save(next);
  };
  const rename = async (ch: ChapterData) => { const title = await askText(t('Name of the chapter'), ch.title); if (title?.trim()) await run(() => api(`${path}/chapters/${ch.id}`, { method: 'PATCH', body: { title } })); };
  const add = async () => { const title = await askText(t('Name of the chapter'), ''); if (title?.trim()) await run(() => api(`${path}/chapters`, { method: 'POST', body: { title } })); };
  const remove = async (l: LessonData) => { if (await askConfirm(t('Remove “{name}” from the course? The progress students made on it is kept, but they no longer see it.', { name: l.title }), t('Remove'))) await run(() => api(`${path}/lessons/${l.id}/archive`, { method: 'POST' })); };
  const last = c.chapters.length - 1;
  return (
    <div className="flex flex-col gap-4">
      {!!c.spareVideos.length && <div className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">{t('Class videos of this course that are not in any lesson: {n}. Students do not see them once the course is published. Add them with “Add lesson”.', { n: c.spareVideos.length })}</div>}
      {c.chapters.map((ch, ci) => (
        <Card key={ch.id} className="m-0" title={ch.title} actions={<>
          <Button size="sm" variant="ghost" disabled={!ci} aria-label={t('Move {name} up', { name: ch.title })} onClick={() => save(shift(c.chapters, ci, ci - 1))}><Icon name="up" /></Button>
          <Button size="sm" variant="ghost" disabled={ci === last} aria-label={t('Move {name} down', { name: ch.title })} onClick={() => save(shift(c.chapters, ci, ci + 1))}><Icon name="down" /></Button>
          <Button size="sm" variant="ghost" aria-label={t('Rename {name}', { name: ch.title })} onClick={() => rename(ch)}><Icon name="edit" /></Button>
          {!ch.lessons.length && <Button size="sm" variant="ghost" aria-label={t('Remove {name}', { name: ch.title })} onClick={() => run(() => api(`${path}/chapters/${ch.id}/archive`, { method: 'POST' }))}><Icon name="trash" /></Button>}
        </>}>
          <div onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag && !ch.lessons.length) put(drag.chapter, drag.at, ci, 0); }}>
            {!ch.lessons.length ? <Empty>{t('No lessons in this chapter yet.')}</Empty> : (
              <ul className="m-0 list-none divide-y divide-border p-0">
                {ch.lessons.map((l, li) => (
                  <li key={l.id} draggable onDragStart={() => setDrag({ id: l.id, chapter: ci, at: li })} onDragEnd={() => setDrag(null)}
                    onDrop={(e) => { e.stopPropagation(); if (drag && drag.id !== l.id) put(drag.chapter, drag.at, ci, li); }} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${drag?.id === l.id ? 'opacity-50' : ''}`}>
                    <span className="cursor-grab text-muted-foreground" aria-hidden><Icon name={KIND[l.kind]} /></span>
                    <span className="min-w-40 flex-1 text-sm">
                      <b className="font-medium">{l.title}</b>
                      <span className="mt-0.5 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        {l.gap ? <Badge tone="warn">{t(GAP[l.gap])}</Badge> : c.pace !== 'all' && <span>{opens(l) ? t('Opens on day {n}', { n: opens(l)! + 1 }) : t('Opens on the first day')}</span>}
                        {l.fileName && <span>{l.fileName}</span>}
                      </span>
                    </span>
                    <span className="ml-auto flex">
                      <Button size="sm" variant="ghost" disabled={!ci && !li} aria-label={t('Move {name} up', { name: l.title })} onClick={() => step(ci, li, -1)}><Icon name="up" /></Button>
                      <Button size="sm" variant="ghost" disabled={ci === last && li === ch.lessons.length - 1} aria-label={t('Move {name} down', { name: l.title })} onClick={() => step(ci, li, 1)}><Icon name="down" /></Button>
                      <Button size="sm" variant="ghost" aria-label={t('Edit {name}', { name: l.title })} onClick={() => setForm({ chapterId: ch.id, lesson: l })}><Icon name="edit" /></Button>
                      <Button size="sm" variant="ghost" aria-label={t('Remove {name}', { name: l.title })} onClick={() => remove(l)}><Icon name="trash" /></Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Button size="sm" variant="outline" className="mt-3" onClick={() => setForm({ chapterId: ch.id, lesson: null })}>{t('Add lesson')}</Button>
          </div>
        </Card>
      ))}
      <div><Button variant="outline" onClick={add}>{t('Add chapter')}</Button></div>
      {form && <LessonForm course={c} path={path} chapterId={form.chapterId} lesson={form.lesson} onClose={() => setForm(null)} onSaved={() => { setForm(null); return run(async () => undefined); }} />}
    </div>
  );
}
