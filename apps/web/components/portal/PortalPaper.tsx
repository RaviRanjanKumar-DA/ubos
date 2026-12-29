'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ASSESSMENT_LIMITS, byPerson, isBlank, type Answer, type Mark, type Question } from '@ubos/shared';
import { askConfirm } from '@ubos/ui/Dialogs';
import { t } from '@/lib/i18n';
import { portalApi, PortalError } from '@/lib/portal';

interface PaperFile { id: string; questionId: string; name: string; bytes: number }
interface Paper {
  id: string; title: string; kind: string; instructions: string; number: number; status: 'open' | 'submitted' | 'checked'; questions: Question[]; answers: Record<string, Answer>; files: PaperFile[];
  dueAt?: string | null; now?: string; score?: number; maxScore?: number; percent?: number; passed?: boolean; remark?: string | null; marks?: Record<string, Mark>; shown?: boolean;
}
const fail = (e: unknown) => (e instanceof Error ? e.message : 'Failed');
const clock = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/** One paper: the questions while it is open, the result afterwards. Every answer is saved on its own as soon as it is given. */
export function PortalPaper({ org, id, onBack }: { org: string; id: string; onBack: () => void }) {
  const [p, setP] = useState<Paper | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => portalApi<Paper>(org, `/tries/${id}`).then(setP).catch((e) => setErr(fail(e))), [org, id]);
  useEffect(() => { load(); }, [load]);
  return (
    <section>
      {err && <div className="error">{err}</div>}
      {!p ? !err && <p className="muted">{t('Loading…')}</p> : p.status === 'open' ? <Writing org={org} p={p} onDone={load} onBack={onBack} /> : <Outcome org={org} p={p} />}
      {(!p || p.status !== 'open') && <button className="btn ghost mt-4" onClick={onBack}>{t('Back to tests')}</button>}
    </section>
  );
}

function Writing({ org, p, onDone, onBack }: { org: string; p: Paper; onDone: () => Promise<void>; onBack: () => void }) {
  const [answers, setAnswers] = useState(p.answers);
  const [files, setFiles] = useState(p.files);
  const [state, setState] = useState<'' | 'saving' | 'saved' | 'failed'>('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const waiting = useRef(new Map<string, Answer>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const base = `/tries/${p.id}`;

  /** Sends what is not saved yet, one go after the other so that an older answer never lands on a newer one. What fails stays in line. */
  const line = useRef<Promise<boolean>>(Promise.resolve(true));
  const flush = useCallback(() => (line.current = line.current.then(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const todo = [...waiting.current];
    if (!todo.length) return true;
    setState('saving');
    const ok = await Promise.all(todo.map(([q, a]) => portalApi(org, `${base}/answers/${q}`, { method: 'PUT', body: a, keepalive: true }).then(() => { if (waiting.current.get(q) === a) waiting.current.delete(q); return true; }).catch((e) => { if (e instanceof PortalError && e.status === 409) onDone(); return false; })));
    const all = ok.every(Boolean);
    setState(!all ? 'failed' : waiting.current.size ? 'saving' : 'saved');
    if (!all) timer.current = setTimeout(flush, 5000);
    return all;
  })), [org, base, onDone]);
  const give = (q: string, a: Answer, soon: boolean) => {
    setAnswers((x) => ({ ...x, [q]: a })); waiting.current.set(q, a); setState('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, soon ? 0 : 800);
  };
  // Leaving the page, locking the phone or switching the app sends the last words at once.
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hide); window.addEventListener('pagehide', flush);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', flush); flush(); };
  }, [flush]);

  const handIn = useCallback(async (asked: boolean) => {
    setBusy('hand'); setErr('');
    const ok = await flush();
    if (asked && !ok) { setErr(t('Some answers are not saved yet. Check your internet and try again.')); setBusy(''); return; }
    try { await portalApi(org, `${base}/hand-in`, { method: 'POST' }); } catch (e) { if (!(e instanceof PortalError && e.status === 409)) { setErr(fail(e)); setBusy(''); return; } }
    await onDone();
  }, [flush, org, base, onDone]);

  // The clock follows the server's time, so a wrong clock on the phone does not matter.
  useEffect(() => {
    if (!p.dueAt) return;
    const end = Date.now() + new Date(p.dueAt).getTime() - new Date(p.now!).getTime();
    let over = false;
    const tick = () => { const s = Math.max(0, Math.ceil((end - Date.now()) / 1000)); setLeft(s); if (!s && !over) { over = true; handIn(false); } };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [p.dueAt, p.now, handIn]);

  const given = (q: Question) => !isBlank(answers[q.id]) || files.some((f) => f.questionId === q.id);
  const empty = p.questions.filter((q) => !given(q)).length;
  const ask = async () => { if (await askConfirm(empty ? t('Hand in now? You have not answered {n} of {of} questions.', { n: empty, of: p.questions.length }) : t('Hand in now? You cannot change your answers afterwards.'), t('Hand in'))) handIn(true); };
  const add = async (q: string, file: File) => {
    if (file.size > ASSESSMENT_LIMITS.fileBytes) { setErr(t('Choose a file under 20 MB')); return; }
    setBusy(q); setErr('');
    try { const f = await portalApi<PaperFile>(org, `${base}/answers/${q}/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', file }); setFiles((x) => [...x, f]); } catch (e) { setErr(fail(e)); }
    setBusy('');
  };
  const drop = (f: PaperFile) => portalApi(org, `${base}/files/${f.id}`, { method: 'DELETE' }).then(() => setFiles((x) => x.filter((y) => y.id !== f.id))).catch((e) => setErr(fail(e)));
  return (
    <>
      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-3 bg-card px-1 py-2">
        <h3 className="portal-h2 m-0 flex-1">{p.title}</h3>
        <span className="small muted" role="status">{state === 'saving' ? t('Saving…') : state === 'saved' ? t('Saved') : state === 'failed' ? t('Not saved yet, trying again') : ''}</span>
        {left !== null && <b className={`tabular-nums ${left < 60 ? 'text-bad' : ''}`} role="timer" aria-label={t('Time left')}>{clock(left)}</b>}
      </div>
      {err && <div className="error">{err}</div>}
      {p.instructions && <p className="text-sm whitespace-pre-wrap">{p.instructions}</p>}
      <ol className="m-0 flex list-none flex-col gap-6 p-0">
        {p.questions.map((q, i) => (
          <li key={q.id}>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 p-0 font-medium break-words whitespace-pre-wrap">{i + 1}. {q.text} <span className="small muted font-normal">({q.marks === 1 ? t('1 mark') : t('{n} marks', { n: q.marks })}{q.type === 'multi' ? `, ${t('choose all that are right')}` : ''})</span></legend>
              {q.options ? (
                <div className="flex flex-col gap-2">
                  {q.options.map((o) => {
                    const now = answers[q.id]?.choice ?? [], on = now.includes(o.id);
                    return (
                      <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-md border border-solid px-3 py-2 ${on ? 'border-brand bg-brand-50' : 'border-border'}`}>
                        <input className="mt-1" type={q.type === 'single' ? 'radio' : 'checkbox'} name={q.id} checked={on} onChange={() => give(q.id, { choice: q.type === 'single' ? [o.id] : on ? now.filter((x) => x !== o.id) : [...now, o.id] }, true)} />
                        <span className="min-w-0 break-words whitespace-pre-wrap">{o.text}</span>
                      </label>
                    );
                  })}
                  {q.type === 'single' && !!answers[q.id]?.choice?.length && <div><button type="button" className="link-btn small" onClick={() => give(q.id, { choice: [] }, true)}>{t('Clear my choice')}</button></div>}
                </div>
              ) : q.type === 'number' || q.type === 'short' ? (
                <input className="input max-w-sm" aria-label={t('Answer to question {n}', { n: i + 1 })} inputMode={q.type === 'number' ? 'decimal' : 'text'} maxLength={500} value={answers[q.id]?.text ?? ''} onChange={(e) => give(q.id, { text: e.target.value }, false)} />
              ) : (
                <>
                  {q.type === 'long' && <textarea className="input" rows={7} aria-label={t('Answer to question {n}', { n: i + 1 })} maxLength={ASSESSMENT_LIMITS.answerMax} value={answers[q.id]?.text ?? ''} onChange={(e) => give(q.id, { text: e.target.value }, false)} />}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {files.filter((f) => f.questionId === q.id).map((f) => <span key={f.id} className="badge grey">{f.name} <button type="button" className="link-btn" aria-label={t('Remove {name}', { name: f.name })} onClick={() => drop(f)}>✕</button></span>)}
                    {files.filter((f) => f.questionId === q.id).length < ASSESSMENT_LIMITS.filesPerQuestion && <label className="btn sm outline cursor-pointer">{busy === q.id ? t('Uploading…') : t('Add photo or PDF')}<input type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) add(q.id, f); }} /></label>}
                  </div>
                </>
              )}
            </fieldset>
          </li>
        ))}
      </ol>
      <div className="row mt-6"><button className="btn" disabled={!!busy} onClick={ask}>{busy === 'hand' ? t('Handing in…') : t('Hand in')}</button><button className="btn ghost" onClick={async () => { await flush(); onBack(); }}>{t('Finish later')}</button><span className="small muted">{t('{n} of {of} answered', { n: p.questions.length - empty, of: p.questions.length })}</span></div>
    </>
  );
}

const words = (q: Question, a: Answer | undefined) => (q.options ? q.options.filter((o) => a?.choice?.includes(o.id)).map((o) => o.text).join(', ') : a?.text?.trim() ?? '');
const right = (q: Question) => (q.options ? q.options.filter((o) => q.correct?.includes(o.id)).map((o) => o.text).join(', ') : q.type === 'number' ? String(q.value) : (q.accept ?? []).join(' / '));

function Outcome({ org, p }: { org: string; p: Paper }) {
  const [err, setErr] = useState('');
  const open = async (f: PaperFile) => {
    const w = window.open('', '_blank');
    try { const url = URL.createObjectURL(await portalApi<Blob>(org, `/tries/${p.id}/files/${f.id}`, { blob: true })); if (w) w.location.href = url; else window.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    catch (e) { w?.close(); setErr(fail(e)); }
  };
  return (
    <>
      <h3 className="portal-h2">{p.title}</h3>
      {err && <div className="error">{err}</div>}
      {p.status === 'submitted' ? <p>{t('Your paper is handed in. Your teacher is checking it, and the result will show here.')}</p> : (
        <p className="text-lg"><b>{t('{done} of {of}', { done: p.score!, of: p.maxScore! })}</b> ({Math.round(p.percent ?? 0)}%) <span className={`badge ${p.passed ? 'ok' : 'warn'}`}>{p.passed ? t('Passed') : t('Not passed')}</span></p>
      )}
      {p.remark && <p className="whitespace-pre-wrap">{p.remark}</p>}
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {p.questions.map((q, i) => {
          const m = p.marks?.[q.id], fs = p.files.filter((f) => f.questionId === q.id);
          return (
            <li key={q.id} className="border-0 border-t border-solid border-border pt-3 text-sm">
              <p className="m-0 font-medium break-words whitespace-pre-wrap">{i + 1}. {q.text} {m && <span className={`badge ${m.right === true ? 'ok' : m.right === false ? 'bad' : 'grey'}`}>{m.marks} / {q.marks}</span>}</p>
              <p className="m-0 mt-1 break-words whitespace-pre-wrap"><span className="muted">{t('Your answer')}: </span>{words(q, p.answers[q.id]) || (!fs.length && '—')}{fs.map((f) => <button key={f.id} className="link-btn ml-2" onClick={() => open(f)}>{f.name}</button>)}</p>
              {p.shown && !byPerson(q) && <p className="m-0 mt-1"><span className="muted">{t('Right answer')}: </span>{right(q)}</p>}
              {p.shown && q.explain && <p className="m-0 mt-1 muted whitespace-pre-wrap">{q.explain}</p>}
              {m?.note && <p className="m-0 mt-1 whitespace-pre-wrap"><span className="muted">{t('Teacher')}: </span>{m.note}</p>}
            </li>
          );
        })}
      </ol>
    </>
  );
}
