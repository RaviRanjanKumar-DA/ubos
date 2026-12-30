'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CANDIDATE_STAGES, OPEN_STAGES, type CandidateStage } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Field, Input } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { openResume, recruit, STAGE_TONE, uploadResume, type CandidateView, type Say } from '@/lib/recruitment';
import { RESUME_TYPES } from './AddCandidate';

/** Where the candidate stands and what can be done next. */
export function CandidateSteps({ d, canHire, onDone }: { d: CandidateView; canHire: boolean; onDone: Say }) {
  const c = d.candidate, offer = d.offers.find((o) => o.status === 'accepted'), router = useRouter();
  const [ask, setAsk] = useState<'' | 'no' | 'hire'>(''), [reason, setReason] = useState(''), [tell, setTell] = useState(!!c.email), [on, setOn] = useState(offer?.joiningOn ?? istDay(new Date())), [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); setAsk(''); onDone({ kind: 'notice', text: t('Saved.') }); } catch (e) { onDone({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const move = (stage: CandidateStage) => run(() => recruit(`/candidates/${c.id}/stage`, 'POST', { stage }));
  const open = OPEN_STAGES.includes(c.stage);
  return (
    <Card title={t('Step')}>
      <div className="flex flex-wrap items-center gap-2"><Badge tone={STAGE_TONE[c.stage]}>{t(CANDIDATE_STAGES[c.stage])}</Badge>{c.reason && <span className="text-sm text-muted-foreground">{c.reason}</span>}{c.employeeId && <Link href={`/app/hr/${c.employeeId}`} className="text-sm">{t('Open the employee file')}</Link>}</div>
      {c.stage !== 'hired' && (
        <div className="mt-3 flex flex-wrap gap-2">
          {c.stage === 'applied' && <Button size="sm" disabled={busy} onClick={() => void move('shortlisted')}>{t('Shortlist')}</Button>}
          {open && canHire && ask !== 'hire' && <Button size="sm" variant={offer ? 'primary' : 'outline'} disabled={busy} onClick={() => setAsk('hire')}>{t('Make an employee')}</Button>}
          {open && ask !== 'no' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsk('no')}>{t('Not selected')}</Button>}
          {open && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void move('withdrawn')}>{t('Withdrew')}</Button>}
          {!open && <Button size="sm" variant="outline" disabled={busy} onClick={() => void move('applied')}>{t('Take back in')}</Button>}
        </div>
      )}
      {ask === 'no' && (
        <div className="mt-3 flex flex-col gap-3 rounded-md bg-secondary p-3">
          <Field label={t('Reason, only for your team')}><Input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tell} disabled={!c.email} onChange={(e) => setTell(e.target.checked)} />{t('Tell the candidate politely by email (without the reason)')}</label>
          <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void run(() => recruit(`/candidates/${c.id}/stage`, 'POST', { stage: 'rejected', reason: reason || null, tell }))}>{t('Save')}</Button><Button size="sm" variant="ghost" onClick={() => setAsk('')}>{t('Close')}</Button></div>
        </div>
      )}
      {ask === 'hire' && (
        <div className="mt-3 flex flex-col gap-3 rounded-md bg-secondary p-3">
          <p className="m-0 text-sm">{offer ? t('A new employee file is made with the position and pay of the accepted offer, and your joining checklist.') : t('There is no accepted offer yet. You can still make the employee file; fill in the pay there.')}</p>
          <Field label={t('Joining date')} className="max-w-xs"><Input type="date" required value={on} onChange={(e) => setOn(e.target.value)} /></Field>
          <div className="flex gap-2"><Button size="sm" disabled={busy || !on} onClick={() => void run(async () => { const r = await recruit<{ employeeId: string }>(`/candidates/${c.id}/hire`, 'POST', { joiningOn: on }); router.push(`/app/hr/${r.employeeId}`); })}>{t('Make an employee')}</Button><Button size="sm" variant="ghost" onClick={() => setAsk('')}>{t('Close')}</Button></div>
        </div>
      )}
    </Card>
  );
}

/** What the candidate told, and the résumé. */
export function CandidateFacts({ d, onDone }: { d: CandidateView; onDone: Say }) {
  const c = d.candidate, pick = useRef<HTMLInputElement>(null), router = useRouter(), [busy, setBusy] = useState(false);
  const facts: [string, string | null | undefined][] = [['Mobile number', c.mobile], ['Email', c.email], ['City', c.city], ['Experience', c.years == null ? null : t('{n} years', { n: c.years })], ['Present pay', c.payNow], ['Expected pay', c.payWanted], ['Can join in', c.noticeDays == null ? null : t('{n} days', { n: c.noticeDays })]];
  const run = async (fn: () => Promise<unknown>, say?: string) => { setBusy(true); try { await fn(); if (say) onDone({ kind: 'notice', text: say }); } catch (e) { onDone({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const erase = async () => { if (await askConfirm(t('Erase {name} for good, with résumé, notes, interviews and offers? This cannot be undone.', { name: c.name }))) await run(async () => { await recruit(`/candidates/${c.id}`, 'DELETE'); router.push(`/app/recruitment/jobs/${c.job.id}`); }); };
  return (
    <Card title={t('About the candidate')}>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        {facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{t(k)}</dt><dd className="m-0 break-words">{v}</dd></div>)}
      </dl>
      {c.message && <p className="mb-0 mt-3 whitespace-pre-wrap break-words text-sm">{c.message}</p>}
      {c.answers.map((a) => <div key={a.label} className="mt-3 text-sm"><div className="text-muted-foreground">{a.label}</div><div className="whitespace-pre-wrap break-words">{['Yes', 'No'].includes(a.value) ? t(a.value) : a.value}</div></div>)}
      <div className="mt-4 flex flex-wrap gap-2">
        {c.resumeName && <Button size="sm" disabled={busy} onClick={() => void run(() => openResume(`/candidates/${c.id}`, c.resumeName!))}>{t('Download the résumé')}</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => pick.current?.click()}>{c.resumeName ? t('Replace it') : t('Add the résumé')}</Button>
        <input ref={pick} type="file" className="hidden" accept={RESUME_TYPES} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => uploadResume(c.id, f), t('Saved.')); }} />
        {c.stage !== 'hired' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void erase()}>{t('Erase this person')}</Button>}
      </div>
      {d.others.length > 0 && <div className="mt-4 text-sm"><div className="text-muted-foreground">{t('Also applied for')}</div>{d.others.map((o) => <div key={o.id}><Link href={`/app/recruitment/candidates/${o.id}`}>{o.job.title}</Link> · {t(CANDIDATE_STAGES[o.stage])}</div>)}</div>}
    </Card>
  );
}
