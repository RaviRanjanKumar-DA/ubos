'use client';

import { useState } from 'react';
import { Button, Card } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { recruit, type CandidateView, type Say } from '@/lib/recruitment';

/** History lines are kept in English and told in the language of the reader. */
function eventText(s: string) {
  const [, what, rest] = s.match(/^(Moved to|Interview planned:|Interview moved to|Hired as) (.+)$/) ?? [];
  return what ? `${t(what)} ${t(rest)}` : t(s);
}

/** Notes of the team and what happened so far. */
export function CandidateNotes({ d, onDone }: { d: CandidateView; onDone: Say }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false);
  const add = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); try { await recruit(`/candidates/${d.candidate.id}/notes`, 'POST', { text }); setText(''); onDone({ kind: 'notice', text: t('Saved.') }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  return (
    <Card title={t('Notes and history')}>
      <form onSubmit={add} className="flex flex-col gap-2"><textarea className="input" rows={2} maxLength={2000} required aria-label={t('Note')} placeholder={t('A note for your team')} value={text} onChange={(e) => setText(e.target.value)} /><div><Button type="submit" size="sm" variant="outline" disabled={busy || !text.trim()}>{t('Add the note')}</Button></div></form>
      <div className="mt-4 flex flex-col gap-3 text-sm">
        {d.notes.map((n) => <div key={n.id}><div className="text-xs text-muted-foreground">{istWhen(n.createdAt)} · {n.userId ? d.names[n.userId] ?? '—' : t('Candidate')}</div>{n.kind === 'note' ? <div className="mt-1 whitespace-pre-wrap break-words rounded-md bg-secondary p-2.5">{n.text}</div> : <div>{eventText(n.text)}</div>}</div>)}
      </div>
    </Card>
  );
}
