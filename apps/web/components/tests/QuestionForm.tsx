'use client';

import { useState } from 'react';
import { answerNumber, ASSESSMENT_LIMITS, TEST_QUESTION_TYPES, type Question, type TestQuestionType } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { Button, Field, Input, Message, Select } from '@/components/ui';

const blank = () => ['a', 'b', 'c', 'd'].map((id) => ({ id, text: '' }));

export function QuestionForm({ path, question: q, onClose, onSaved }: { path: string; question: Question | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ type: (q?.type ?? 'single') as TestQuestionType, text: q?.text ?? '', marks: String(q?.marks ?? 1), explain: q?.explain ?? '', options: q?.options ?? blank(), correct: q?.correct ?? [], value: q?.value === undefined ? '' : String(q.value), tolerance: String(q?.tolerance ?? 0), accept: (q?.accept ?? []).join('\n') });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const choices = f.type === 'single' || f.type === 'multi';
  const setOption = (i: number, text: string) => setF({ ...f, options: f.options.map((o, j) => (j === i ? { ...o, text } : o)) });
  const tick = (id: string) => setF({ ...f, correct: f.type === 'single' ? [id] : f.correct.includes(id) ? f.correct.filter((x) => x !== id) : [...f.correct, id] });
  const addOption = () => { const free = 'abcdefghijklmnop'.split('').find((c) => !f.options.some((o) => o.id === c))!; setF({ ...f, options: [...f.options, { id: free, text: '' }] }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const options = f.options.filter((o) => o.text.trim()), value = answerNumber(f.value), tolerance = answerNumber(f.tolerance || '0');
    if (f.type === 'number' && (value === null || tolerance === null)) return setErr(t('Give the right number'));
    setBusy(true);
    const body = { type: f.type, text: f.text, marks: Number(f.marks), explain: f.explain, ...(choices ? { options, correct: f.correct.filter((c) => options.some((o) => o.id === c)) } : f.type === 'number' ? { value, tolerance } : f.type === 'short' ? { accept: f.accept.split('\n').map((s) => s.trim()).filter(Boolean) } : {}) };
    try { await api(q ? `${path}/questions/${q.id}` : `${path}/questions`, { method: q ? 'PUT' : 'POST', body }); onSaved(); } catch (x) { setErr(t(errorText(x))); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <form className="modal modal-wide flex flex-col gap-3" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2 className="m-0">{q ? t('Edit question') : t('Add question')}</h2>
        <Message kind="error">{err}</Message>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('Kind of answer')}><Select value={f.type} options={Object.entries(TEST_QUESTION_TYPES).map(([k, l]) => [k, t(l)])} onChange={(e) => { const type = e.target.value as TestQuestionType; setF({ ...f, type, correct: type === 'single' ? f.correct.slice(0, 1) : f.correct }); }} /></Field>
          <Field label={t('Marks')}><Input type="number" required min={1} max={100} value={f.marks} onChange={(e) => setF({ ...f, marks: e.target.value })} /></Field>
        </div>
        <Field label={t('Question')}><textarea className="input" rows={3} required autoFocus maxLength={4000} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
        {choices && (
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-1 p-0 text-sm font-medium">{f.type === 'single' ? t('Choices. Mark the right one.') : t('Choices. Mark every right one.')}</legend>
            {f.options.map((o, i) => (
              <div key={o.id} className="flex items-center gap-2">
                <input type={f.type === 'single' ? 'radio' : 'checkbox'} name="right" aria-label={t('Choice {n} is right', { n: i + 1 })} checked={f.correct.includes(o.id)} onChange={() => tick(o.id)} />
                <Input className="flex-1" maxLength={1000} aria-label={t('Choice {n}', { n: i + 1 })} value={o.text} onChange={(e) => setOption(i, e.target.value)} />
                {f.options.length > 2 && <Button size="sm" variant="ghost" aria-label={t('Remove choice {n}', { n: i + 1 })} onClick={() => setF({ ...f, options: f.options.filter((x) => x.id !== o.id), correct: f.correct.filter((c) => c !== o.id) })}><Icon name="close" /></Button>}
              </div>
            ))}
            {f.options.length < ASSESSMENT_LIMITS.options && <div><Button size="sm" variant="outline" onClick={addOption}>{t('Add choice')}</Button></div>}
          </fieldset>
        )}
        {f.type === 'number' && <div className="grid gap-3 md:grid-cols-2"><Field label={t('Right number')}><Input required inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field><Field label={t('How far off is still right')} hint={t('0 = it must be exact')}><Input inputMode="decimal" value={f.tolerance} onChange={(e) => setF({ ...f, tolerance: e.target.value })} /></Field></div>}
        {f.type === 'short' && <Field label={t('Right answers, one on each line')} hint={t('Capital letters, spaces and a full stop at the end do not matter.')}><textarea className="input" rows={3} required value={f.accept} onChange={(e) => setF({ ...f, accept: e.target.value })} /></Field>}
        {(f.type === 'long' || f.type === 'file') && <p className="m-0 text-sm text-muted-foreground">{t('You check this one. The student can also add a photo or PDF.')}</p>}
        <Field label={t('Explanation or what you look for (optional)')} hint={t('Students see it only with the right answers.')}><textarea className="input" rows={2} maxLength={2000} value={f.explain} onChange={(e) => setF({ ...f, explain: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onClose}>{t('Cancel')}</Button><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button></div>
      </form>
    </div>
  );
}
