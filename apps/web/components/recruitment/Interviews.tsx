'use client';

import { useState } from 'react';
import Link from 'next/link';
import { INTERVIEW_MODES, OPEN_STAGES } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Stars } from '@/components/surveys/Stars';
import { Badge, Button, Card } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { ADVICE, INTERVIEW_STATUS, recruit, type CandidateView, type Interview, type Say } from '@/lib/recruitment';
import { InterviewForm } from './InterviewForm';

/** The interviews of one candidate, with what the interviewers wrote. */
export function Interviews({ d, people, onDone }: { d: CandidateView; people: { id: string; name: string }[]; onDone: Say }) {
  const [open, setOpen] = useState<string | null>(null), c = d.candidate, going = OPEN_STAGES.includes(c.stage);
  const saved = (told: boolean) => { setOpen(null); onDone({ kind: 'notice', text: told ? t('Saved. The candidate got an email.') : t('Saved.') }); };
  const end = async (i: Interview, status: string) => {
    if (status === 'cancelled' && !(await askConfirm(t('Cancel this interview? The candidate is told by email.')))) return;
    try { await recruit(`/interviews/${i.id}/end`, 'POST', { status }); onDone({ kind: 'notice', text: t('Saved.') }); } catch (e) { onDone({ kind: 'error', text: errorText(e) }); }
  };
  return (
    <Card title={t('Interviews')} actions={going && open !== 'new' && <Button size="sm" variant="outline" onClick={() => setOpen('new')}>{t('Plan an interview')}</Button>}>
      {open === 'new' && <InterviewForm candidateId={c.id} people={people} hasEmail={!!c.email} onDone={saved} onClose={() => setOpen(null)} />}
      {!d.interviews.length && open !== 'new' && <p className="m-0 text-sm text-muted-foreground">{t('No interview yet.')}</p>}
      <div className="flex flex-col gap-4">
        {d.interviews.map((i) => (
          <div key={i.id} className="text-sm">
            <div className="flex flex-wrap items-center gap-2"><b>{istWhen(i.startsAt)}</b><Badge tone={INTERVIEW_STATUS[i.status][1]}>{t(INTERVIEW_STATUS[i.status][0])}</Badge><span className="text-muted-foreground">{t(INTERVIEW_MODES[i.mode])}, {t('{n} minutes', { n: i.minutes })}</span></div>
            <div className="mt-1 text-muted-foreground">{i.interviewerIds.map((x) => d.names[x] ?? '—').join(', ')}{i.mode === 'office' && i.place ? ` · ${i.place}` : ''}</div>
            {i.feedback.map((f) => <div key={f.userId} className="mt-2 rounded-md bg-secondary p-3"><div className="flex flex-wrap items-center gap-2"><b>{d.names[f.userId] ?? '—'}</b><Stars value={f.rating} /><span>{t(ADVICE[f.advice])}</span></div>{f.text && <p className="m-0 mt-1 whitespace-pre-wrap break-words">{f.text}</p>}</div>)}
            {i.status === 'planned' && open !== i.id && (
              <div className="mt-2 flex flex-wrap gap-2">
                {i.mode === 'video' && i.place && <a className="btn sm" href={i.place} target="_blank" rel="noreferrer">{t('Join by video')}</a>}
                <Link className="btn sm outline" href={`/app/recruitment/interviews/${i.id}`}>{t('Write feedback')}</Link>
                <Button size="sm" variant="ghost" onClick={() => setOpen(i.id)}>{t('Move')}</Button>
                <Button size="sm" variant="ghost" onClick={() => void end(i, 'no_show')}>{t('Did not come')}</Button>
                <Button size="sm" variant="ghost" onClick={() => void end(i, 'cancelled')}>{t('Cancel')}</Button>
              </div>
            )}
            {open === i.id && <InterviewForm candidateId={c.id} interview={i} people={people} hasEmail={!!c.email} onDone={saved} onClose={() => setOpen(null)} />}
          </div>
        ))}
      </div>
    </Card>
  );
}
