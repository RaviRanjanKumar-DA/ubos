'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Empty, Field, Input, Message, Select } from '@/components/ui';
import type { Course } from './RecordingRow';

export interface Room { id: string; meeting: string; name: string; packageId: string; review: boolean }

/** The same Zoom meeting used for every class of a course: its recordings go there without making an event each time. */
export function Rooms({ rooms, courses, onChange }: { rooms: Room[]; courses: Course[]; onChange: () => void }) {
  const empty = { meeting: '', name: '', packageId: courses[0]?.id ?? '', review: false };
  const [form, setForm] = useState<(typeof empty & { id?: string }) | null>(null);
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const { id, meeting, ...rest } = form!;
    try { await api(`/api/v1/recordings/rooms${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body: id ? rest : { meeting, ...rest } }); setForm(null); onChange(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not save')); }
  };
  const remove = async (r: Room) => {
    if (!(await askConfirm(t('Stop taking recordings of this meeting? Videos already in the course stay.'), t('Stop')))) return;
    await api(`/api/v1/recordings/rooms/${r.id}`, { method: 'DELETE' }).catch((x) => setErr(x instanceof ApiError ? x.message : t('Could not save')));
    onChange();
  };
  return (
    <Card title={t('Meetings used for every class')} actions={!form && !!courses.length && <Button size="sm" variant="outline" onClick={() => setForm(empty)}>{t('Add a meeting')}</Button>}>
      <p className="m-0 pb-2 text-sm text-muted-foreground">{t('Do you teach a course on the same Zoom link every time? Add it once. For a single class or workshop, choose the course on the event instead.')}</p>
      {form && (
        <form className="flex flex-col gap-3 rounded-md bg-secondary p-3" onSubmit={save}>
          {!form.id && <Field label={t('Zoom join link or meeting number')}><Input required minLength={9} maxLength={500} placeholder="https://zoom.us/j/…" value={form.meeting} onChange={(e) => setForm({ ...form, meeting: e.target.value })} /></Field>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Name of the class')} hint={t('The date is added to it for each recording.')}><Input required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={t('Goes into the course')}><Select value={form.packageId} options={courses.map((c) => [c.id, c.name])} onChange={(e) => setForm({ ...form, packageId: e.target.value })} /></Field>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.review} onChange={(e) => setForm({ ...form, review: e.target.checked })} />{t('I want to check each recording before students see it')}</label>
          <div className="flex gap-2"><Button type="submit" size="sm">{t('Save')}</Button><Button size="sm" variant="ghost" onClick={() => setForm(null)}>{t('Cancel')}</Button></div>
        </form>
      )}
      <Message kind="error">{err}</Message>
      {!rooms.length && !form && <Empty>{t('No meeting added yet.')}</Empty>}
      <ul className="m-0 list-none divide-y divide-border p-0">{rooms.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span className="min-w-0"><b>{r.name}</b> {r.review && <Badge tone="grey">{t('Checked first')}</Badge>}<span className="block text-xs text-muted-foreground">{r.meeting} · {courses.find((c) => c.id === r.packageId)?.name ?? t('Course')}</span></span>
          <span className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setForm({ id: r.id, meeting: r.meeting, name: r.name, packageId: r.packageId, review: r.review })}>{t('Change')}</Button><Button size="sm" variant="ghost" onClick={() => remove(r)}>{t('Stop')}</Button></span>
        </li>
      ))}</ul>
    </Card>
  );
}
