'use client';

import { useState } from 'react';
import { INTERVIEW_MODES, type InterviewMode } from '@ubos/shared';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { fromIstInput, istAt, toIstInput } from '@/lib/ist';
import { recruit, type Interview } from '@/lib/recruitment';

/** Plans an interview, or moves one that is planned. */
export function InterviewForm({ candidateId, interview, people, hasEmail, onDone, onClose }: { candidateId: string; interview?: Interview; people: { id: string; name: string }[]; hasEmail: boolean; onDone: (told: boolean) => void; onClose: () => void }) {
  const [f, setF] = useState({ at: toIstInput(interview ? new Date(interview.startsAt) : istAt(11, 1)), minutes: String(interview?.minutes ?? 30), mode: interview?.mode ?? 'video' as InterviewMode, place: interview?.place ?? '' });
  const [who, setWho] = useState<string[]>(interview?.interviewerIds ?? []), [tell, setTell] = useState(hasEmail), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!who.length) return setErr(t('Choose who holds the interview'));
    setBusy(true); setErr('');
    try {
      const r = await recruit<{ told: boolean }>(interview ? `/interviews/${interview.id}` : `/candidates/${candidateId}/interviews`, interview ? 'PUT' : 'POST', { startsAt: fromIstInput(f.at).toISOString(), minutes: Number(f.minutes), mode: f.mode, place: f.mode === 'phone' ? null : f.place || null, interviewerIds: who, tell });
      onDone(r.told);
    } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  const left = people.filter((p) => !who.includes(p.id));
  return (
    <form onSubmit={save} className="mt-3 grid gap-3 rounded-md bg-secondary p-3 sm:grid-cols-2">
      {err && <div className="sm:col-span-2"><Message kind="error">{err}</Message></div>}
      <Field label={t('When (India time)')}><Input type="datetime-local" required value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></Field>
      <Field label={t('Minutes')}><Input type="number" min={10} max={480} required value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /></Field>
      <Field label={t('How')}><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as InterviewMode, place: '' })} options={Object.entries(INTERVIEW_MODES).map(([k, l]) => [k, t(l)])} /></Field>
      {f.mode === 'video' && <Field label={t('Video link')} hint={t('Leave it empty and UBOS makes a free video room.')}><Input type="url" maxLength={300} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} placeholder="https://" /></Field>}
      {f.mode === 'office' && <Field label={t('Address')}><Input required maxLength={300} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} /></Field>}
      <Field label={t('Who holds the interview')} className="sm:col-span-2">
        <Select value="" onChange={(e) => e.target.value && setWho([...who, e.target.value].slice(0, 6))} options={[['', t('Choose a person')], ...left.map((p) => [p.id, p.name] as [string, string])]} />
      </Field>
      {who.length > 0 && <div className="flex flex-wrap gap-2 sm:col-span-2">{who.map((id) => <Button key={id} size="sm" variant="outline" aria-label={t('Remove {name}', { name: people.find((p) => p.id === id)?.name ?? '' })} onClick={() => setWho(who.filter((x) => x !== id))}>{people.find((p) => p.id === id)?.name ?? '—'} ✕</Button>)}</div>}
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={tell} disabled={!hasEmail} onChange={(e) => setTell(e.target.checked)} />{hasEmail ? t('Invite the candidate by email, with a calendar entry') : t('The candidate has no email, please call them.')}</label>
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" size="sm" disabled={busy}>{interview ? t('Move the interview') : t('Plan the interview')}</Button><Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button></div>
    </form>
  );
}
