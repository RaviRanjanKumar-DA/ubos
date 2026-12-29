'use client';

import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Popup } from '@/components/files/Popup';
import { Badge, Button, Card, DataTable, Field, Input, Stat, StatRow } from '@/components/ui';
import { api } from '@/lib/api';
import { dayText } from '@/lib/business';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { GivePeople } from './GivePeople';
import { STATE_TONE, stateLabel, TRAINING_API, type Learner, type Run, type TrainingData } from './types';

/** Who has the course, how far they are and by when it must be finished. */
export function Learners({ d, run }: { d: TrainingData; run: Run }) {
  const [giving, setGiving] = useState(false), [day, setDay] = useState<Learner | null>(null);
  const n = (s: Learner['state']) => d.people.filter((p) => p.state === s).length, open = d.people.length - n('done');
  const take = async (p: Learner) => { if (await askConfirm(t('Take this course away from {name}? What they studied is kept.', { name: p.name }), t('Take away'))) await run(() => api(`${TRAINING_API}/people/${p.id}`, { method: 'DELETE' })); };
  const remind = () => run(() => api(`${TRAINING_API}/${d.id}/remind`, { method: 'POST' }), t('A reminder was sent in the app to everybody who has not finished.'));
  return (
    <>
      <StatRow><Stat label={t('Learners')} value={d.people.length} /><Stat label={t('Finished')} value={n('done')} /><Stat label={t('Started')} value={n('started')} /><Stat label={t('Late')} value={n('late')} /></StatRow>
      <Card title={t('Learners')} actions={d.isPublished && <>{open > 0 && <Button size="sm" variant="outline" onClick={remind}>{t('Remind them now')}</Button>}<Button size="sm" onClick={() => setGiving(true)}>{t('Give to people')}</Button></>}>
        <DataTable rows={d.people} rowKey={(p) => p.id} empty={d.isPublished ? t('Nobody has this course yet.') : t('Publish the course first, then give it to people.')} columns={[
          { key: 'name', label: t('Name'), render: (p) => <b>{p.name}</b> },
          { key: 'state', label: t('Status'), render: (p) => <Badge tone={STATE_TONE[p.state]}>{stateLabel(p.state)}</Badge> },
          { key: 'done', label: t('Progress'), render: (p) => (p.finishedAt ? t('Finished on {d}', { d: istWhen(p.finishedAt) }) : `${t('{done} of {of}', { done: p.done, of: p.of })} (${p.percent}%)`) },
          { key: 'tests', label: t('Tests passed'), render: (p) => (p.tests.of ? <>{t('{done} of {of}', { done: p.tests.passed, of: p.tests.of })}{p.tests.best !== null && <div className="text-xs text-muted-foreground">{t('Best marks: {n}%', { n: p.tests.best })}</div>}</> : '—') },
          { key: 'due', label: t('Last day'), render: (p) => <button type="button" className="link-btn [font-family:inherit]" aria-label={t('Change the last day of {name}', { name: p.name })} onClick={() => setDay(p)}>{p.dueOn ? dayText(p.dueOn) : t('None')}</button> },
          { key: 'last', label: t('Last studied'), render: (p) => (p.lastAt ? istWhen(p.lastAt) : '—') },
          { key: 'go', label: '', align: 'right', render: (p) => <Button size="sm" variant="ghost" onClick={() => take(p)}>{t('Take away')}</Button> },
        ]} />
      </Card>
      {giving && <GivePeople d={d} run={run} onClose={() => setGiving(false)} />}
      {day && <LastDay p={day} run={run} onClose={() => setDay(null)} />}
    </>
  );
}

function LastDay({ p, run, onClose }: { p: Learner; run: Run; onClose: () => void }) {
  const [dueOn, setDueOn] = useState(p.dueOn ?? '');
  const save = async (e: React.FormEvent) => { e.preventDefault(); await run(() => api(`${TRAINING_API}/people/${p.id}`, { method: 'PATCH', body: { dueOn: dueOn || null } }), t('Saved.')); onClose(); };
  return (
    <Popup title={t('Last day for {name}', { name: p.name })} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <Field label={t('Last day (optional)')} hint={t('Leave it empty when there is no last day.')}><Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
        <div><Button type="submit">{t('Save')}</Button></div>
      </form>
    </Popup>
  );
}
