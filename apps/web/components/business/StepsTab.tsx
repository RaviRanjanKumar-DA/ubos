'use client';

import { useState } from 'react';
import { STEP_STATES, type StepState } from '@ubos/shared';
import { Badge, Button, Card, Message, Select, type Tone } from '@/components/ui';
import { biz, type Overview } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { ProfileForm } from './ProfileForm';

const TONE: Record<StepState, Tone> = { todo: 'grey', doing: 'warn', done: 'ok', not_needed: 'grey' };

/** The registrations this business needs, in order, with why, which papers, and the official website. */
export function StepsTab({ data, canManage, reload }: { data: Overview; canManage: boolean; reload: () => void }) {
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  if (!data.profile) return canManage ? <ProfileForm initial={null} onSaved={reload} /> : <Message>{t('An organization admin has not filled in the business details yet.')}</Message>;
  if (editing) return <ProfileForm initial={data.profile} onSaved={() => { setEditing(false); reload(); }} onClose={() => setEditing(false)} />;
  const mark = async (key: string, state: string) => { setErr(''); try { await biz(`/steps/${key}`, 'PUT', { state }); reload(); } catch (x) { setErr(errorText(x)); } };
  const p = data.progress!;
  const groups = [['must', 'Needed for your business'], ['suggested', 'Good to have']] as const;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind="error">{err}</Message>
      <Card title={t('{done} of {total} needed steps done', { done: p.done, total: p.total })} actions={canManage && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{t('Change business details')}</Button>}>
        <div className="h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100} aria-label={t('Progress')}><div className="h-full bg-brand" style={{ width: `${p.pct}%` }} /></div>
        <p className="mt-3 text-xs text-muted-foreground">{t('This is a guide, not legal advice. Rules differ by state and change: confirm with your CA before you apply.')}</p>
      </Card>
      {groups.map(([level, title]) => (
        <Card key={level} title={t(title)}>
          <ul className="m-0 grid list-none gap-4 p-0">
            {data.steps.filter((s) => s.level === level).map((s) => (
              <li key={s.key} className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4 last:border-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-72">
                  <b>{t(s.title)}</b>
                  <p className="m-0 mt-1 text-sm">{t(s.why, s.vars)}</p>
                  <p className="m-0 mt-1 text-xs text-muted-foreground">{t('Papers')}: {s.documents.map((d) => t(d)).join(', ')}</p>
                  {s.url && <a className="text-sm" href={s.url} target="_blank" rel="noopener noreferrer">{t('Official website')} ({new URL(s.url).hostname.replace(/^www\./, '')})</a>}
                </div>
                {canManage
                  ? <Select aria-label={`${t(s.title)}: ${t('Status')}`} className="max-w-40" value={s.state} onChange={(e) => mark(s.key, e.target.value)} options={Object.entries(STEP_STATES).map(([k, v]) => [k, t(v)])} />
                  : <Badge tone={TONE[s.state]}>{t(STEP_STATES[s.state])}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
