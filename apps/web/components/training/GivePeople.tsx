'use client';

import { useState } from 'react';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { TRAINING_API, type Run, type TrainingData } from './types';

/** Choose people who do not have the course yet. */
export function GivePeople({ d, run, onClose }: { d: TrainingData; run: Run; onClose: () => void }) {
  const [find, setFind] = useState(''), [chosen, setChosen] = useState<string[]>([]), [dueOn, setDueOn] = useState(''), [busy, setBusy] = useState(false);
  const has = new Set(d.people.map((p) => p.userId)), free = d.users.filter((u) => !has.has(u.id)), shown = free.filter((u) => u.name.toLowerCase().includes(find.trim().toLowerCase()));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    await run(() => api(`${TRAINING_API}/${d.id}/people`, { method: 'POST', body: { userIds: chosen, dueOn: dueOn || null } }), t('Given. They were told in the app.'));
    onClose();
  };
  return (
    <Popup title={t('Give this course to people')} onClose={onClose}>
      {!free.length ? <p>{t('Everybody already has this course.')}</p> : (
        <form onSubmit={save} className="flex flex-col gap-3">
          <Field label={t('Find a person')}><Input type="search" value={find} onChange={(e) => setFind(e.target.value)} /></Field>
          <div role="group" aria-label={t('Learners')} className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border border-solid border-border p-2">
            {shown.map((u) => <label key={u.id} className="flex cursor-pointer items-center gap-2 px-1 py-1 text-sm"><input type="checkbox" checked={chosen.includes(u.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))} />{u.name}</label>)}
            {!shown.length && <span className="text-sm text-muted-foreground">{t('Nobody found')}</span>}
          </div>
          <Field label={t('Last day (optional)')} hint={t('A reminder goes out 3 days before, and once more when the day is over.')}><Input type="date" min={istDay(new Date())} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <div><Button type="submit" disabled={busy || !chosen.length}>{t('Give to {n} people', { n: chosen.length })}</Button></div>
        </form>
      )}
    </Popup>
  );
}
