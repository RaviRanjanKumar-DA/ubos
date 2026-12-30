'use client';

import { useState } from 'react';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { PortalPaper } from './PortalPaper';

interface Try { id: string; number: number; submittedAt: string | null; status: string; score?: number; maxScore?: number; percent?: number; passed?: boolean }
export interface StudentTest { id: string; title: string; kind: string; course: string; instructions: string; minutes: number | null; opensAt: string | null; closesAt: string | null; questions: number; marks: number; negativePct: number; passPct: number; triesLeft: number | null; openTry: string | null; canStart: boolean; tries: Try[] }
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const facts = (a: StudentTest) => [a.course, t('Questions: {n}', { n: a.questions }), t('Marks: {n}', { n: a.marks }), a.minutes ? t('Time: {n} min', { n: a.minutes }) : '', a.opensAt && new Date(a.opensAt) > new Date() ? t('Opens {d}', { d: when(a.opensAt) }) : a.closesAt ? t('Hand in by {d}', { d: when(a.closesAt) }) : ''].filter(Boolean).join(' · ');

/** Customer portal: the student's tests and assignments, and the paper that is open. */
export function PortalTests({ org, tests, reload }: { org: string; tests: StudentTest[]; reload: () => Promise<void> }) {
  const [paper, setPaper] = useState<string | null>(null);
  const [begin, setBegin] = useState<StudentTest | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async (a: StudentTest) => {
    setErr(''); setBusy(true);
    try { setPaper((await portalApi<{ id: string }>(org, `/tests/${a.id}/start`, { method: 'POST' })).id); setBegin(null); } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); }
    setBusy(false);
  };
  if (paper) return <PortalPaper key={paper} org={org} id={paper} onBack={() => { setPaper(null); reload(); }} />;
  if (begin) return (
    <section className="max-w-prose">
      <h3 className="portal-h2">{begin.title}</h3>
      <p className="small muted">{facts(begin)}</p>
      {err && <div className="error">{err}</div>}
      {begin.instructions && <p className="whitespace-pre-wrap">{begin.instructions}</p>}
      <ul className="pl-5 text-sm leading-relaxed">
        {!!begin.minutes && <li>{t('You have {n} minutes from the moment you start. When the time is over your paper is handed in by itself.', { n: begin.minutes })}</li>}
        {!!begin.negativePct && <li>{t('Marks are taken away for a wrong choice. A question you leave empty costs nothing.')}</li>}
        <li>{begin.minutes ? t('Your answers are saved as you go. You can close this page and come back, but the clock keeps running.') : t('Your answers are saved as you go. You can close this page and come back.')}</li>
        {begin.triesLeft !== null && <li>{t('Tries left: {n}', { n: begin.triesLeft })}</li>}
      </ul>
      <div className="row"><button className="btn" disabled={busy} onClick={() => start(begin)}>{busy ? t('Opening…') : t('Start now')}</button><button className="btn ghost" onClick={() => { setBegin(null); setErr(''); }}>{t('Not now')}</button></div>
    </section>
  );
  return (
    <>
      {err && <div className="error">{err}</div>}
      <ul className="portal-list">
        {tests.map((a) => (
          <li key={a.id}>
            <div className="portal-li-main">
              <b>{a.title}</b>
              <span className="small muted">{facts(a)}</span>
              {a.tries.map((x) => <span key={x.id} className="small"><button className="link-btn" onClick={() => setPaper(x.id)}>{t('Try {n}', { n: x.number })}: {x.status === 'checked' ? t('{done} of {of}', { done: x.score!, of: x.maxScore! }) : t('being checked')}</button>{x.status === 'checked' && <> <span className={`badge ${x.passed ? 'ok' : 'warn'}`}>{x.passed ? t('Passed') : t('Not passed')}</span></>}</span>)}
            </div>
            <div className="portal-li-act">{a.openTry ? <button className="btn sm" disabled={busy} onClick={() => setPaper(a.openTry)}>{t('Continue')}</button> : a.canStart && <button className="btn sm" onClick={() => setBegin(a)}>{a.tries.length ? t('Try again') : t('Start')}</button>}</div>
          </li>
        ))}
      </ul>
    </>
  );
}
