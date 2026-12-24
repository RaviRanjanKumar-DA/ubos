'use client';

import { useState } from 'react';
import { TEST_QUESTION_TYPES, type Question } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { askConfirm } from '@/components/Dialogs';
import { Icon } from '@/components/Icon';
import { Button, Card, Empty, Message } from '@/components/ui';
import { QuestionForm } from './QuestionForm';
import type { Run, TestData } from './types';

/** The right answer of a question in words, for the teacher's list. */
export function rightAnswer(q: Question): string {
  if (q.options) return q.options.filter((o) => q.correct?.includes(o.id)).map((o) => o.text).join(', ');
  if (q.type === 'number') return `${q.value}${q.tolerance ? ` ± ${q.tolerance}` : ''}`;
  return q.type === 'short' ? (q.accept ?? []).join(' / ') : t('You check this one');
}

export function Questions({ test: a, path, run }: { test: TestData; path: string; run: Run }) {
  const [form, setForm] = useState<Question | 'new' | null>(null);
  const [paste, setPaste] = useState(false);
  const move = (i: number, to: number) => { const ids = a.questions.map((q) => q.id); ids.splice(to, 0, ...ids.splice(i, 1)); return run(() => api(`${path}/questions/order`, { method: 'PUT', body: { ids } })); };
  const remove = async (q: Question) => { if (await askConfirm(t('Remove this question? Papers already begun keep it.'), t('Remove'))) await run(() => api(`${path}/questions/${q.id}/archive`, { method: 'POST' })); };
  return (
    <Card title={t('Questions')} actions={<><Button size="sm" variant="outline" onClick={() => setPaste(true)}>{t('Paste many')}</Button><Button size="sm" onClick={() => setForm('new')}>{t('Add question')}</Button></>}>
      {!!a.begun && <p className="mt-0 text-sm text-muted-foreground">{t('Students have begun {n} papers. Changes here count only for papers begun from now on.', { n: a.begun })}</p>}
      {!a.questions.length ? <Empty>{t('No questions yet. Add them one by one, or paste many from Word.')}</Empty> : (
        <ol className="m-0 list-none divide-y divide-border p-0">
          {a.questions.map((q, i) => (
            <li key={q.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-3">
              <span className="w-6 text-right text-sm text-muted-foreground tabular-nums">{i + 1}.</span>
              <div className="min-w-48 flex-1 text-sm">
                <p className="m-0 font-medium break-words whitespace-pre-wrap">{q.text}</p>
                <p className="m-0 mt-1 text-xs text-muted-foreground">{t(TEST_QUESTION_TYPES[q.type])} · {t('Marks: {n}', { n: q.marks })}</p>
                <p className="m-0 mt-1 text-xs"><span className="text-muted-foreground">{t('Right answer')}: </span>{rightAnswer(q)}</p>
              </div>
              <span className="ml-auto flex">
                <Button size="sm" variant="ghost" disabled={!i} aria-label={t('Move question {n} up', { n: i + 1 })} onClick={() => move(i, i - 1)}><Icon name="up" /></Button>
                <Button size="sm" variant="ghost" disabled={i === a.questions.length - 1} aria-label={t('Move question {n} down', { n: i + 1 })} onClick={() => move(i, i + 1)}><Icon name="down" /></Button>
                <Button size="sm" variant="ghost" aria-label={t('Edit question {n}', { n: i + 1 })} onClick={() => setForm(q)}><Icon name="edit" /></Button>
                <Button size="sm" variant="ghost" aria-label={t('Remove question {n}', { n: i + 1 })} onClick={() => remove(q)}><Icon name="trash" /></Button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {form && <QuestionForm path={path} question={form === 'new' ? null : form} onClose={() => setForm(null)} onSaved={() => { setForm(null); return run(async () => undefined); }} />}
      {paste && <Paste path={path} onClose={() => setPaste(false)} run={run} />}
    </Card>
  );
}

const SAMPLE = '1. Capital of India?\na) Mumbai\nb) Delhi\nc) Pune\nAnswer: b\nMarks: 2\nWhy: Delhi became the capital in 1911\n\n2. 6 x 7\nAnswer: 42\n\n3. National river of India\nAnswer: Ganga | गंगा\n\n4. Explain the Lo Shu grid in your own words';

function Paste({ path, onClose, run }: { path: string; onClose: () => void; run: Run }) {
  const [text, setText] = useState('');
  const [out, setOut] = useState<{ added: number; problems: { line: number; text: string; why: string }[] } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api<NonNullable<typeof out>>(`${path}/questions/paste`, { method: 'POST', body: { text } }); setOut(r); setText(''); await run(async () => undefined); if (!r.problems.length) onClose(); } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  };
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <form className="modal modal-wide flex flex-col gap-3" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2 className="m-0">{t('Paste many questions')}</h2>
        <Message kind="error">{err}</Message>
        {out && <Message>{t('Questions added: {n}.', { n: out.added })}</Message>}
        {!!out?.problems.length && <div className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn"><b>{t('Not added. Correct them and paste them again:')}</b><ul className="m-0 mt-1 pl-5">{out.problems.map((p) => <li key={p.line}>{p.text}: {t(p.why)}</li>)}</ul></div>}
        <p className="m-0 text-sm text-muted-foreground">{t('Write them like this. Without choices the answer is checked as a number or short text; without an answer you check it yourself.')}</p>
        <pre className="m-0 max-h-44 overflow-auto rounded-md bg-secondary p-3 text-xs whitespace-pre-wrap">{SAMPLE}</pre>
        <textarea className="input" rows={10} required maxLength={60_000} aria-label={t('Your questions')} placeholder={t('Paste your questions here')} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>{t('Close')}</Button><Button type="submit" disabled={busy || !text.trim()}>{busy ? t('Saving…') : t('Add them')}</Button></div>
      </form>
    </div>
  );
}
