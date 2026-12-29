'use client';

import Link from 'next/link';
import { useState } from 'react';
import { byPerson, isBlank } from '@ubos/shared';
import { api } from '@/lib/api';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { Badge, Button, Card, DataTable, Input, Message } from '@/components/ui';
import { rightAnswer } from './Questions';
import type { PaperData, PaperRow, Run } from './types';

const score = (r: PaperRow) => `${r.score} / ${r.maxScore} (${Math.round(r.percent ?? 0)}%)`;
export const PaperState = ({ r }: { r: PaperRow }) => (r.status === 'open' ? <Badge tone="grey">{t('Working on it')}</Badge> : r.status === 'submitted' ? <Badge tone="warn">{t('To check')}</Badge> : r.passed ? <Badge tone="ok">{t('Passed')}</Badge> : <Badge tone="bad">{t('Not passed')}</Badge>);

/** Everyone's papers; one opens for checking. */
export function Papers({ path, run, first }: { path: string; run: Run; first: string | null }) {
  const [open, setOpen] = useState(first);
  const [todo, setTodo] = useState(false);
  const { data, error } = useApi<PaperRow[]>(`${path}/attempts`);
  if (open) return <Paper key={open} path={path} id={open} run={run} onBack={() => setOpen(null)} />;
  const rows = data?.filter((r) => !todo || r.status === 'submitted');
  return (
    <Card title={t('Papers handed in')} actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={todo} onChange={(e) => setTodo(e.target.checked)} />{t('Only those to check')}</label>}>
      <Message kind="error">{error?.message}</Message>
      <DataTable rows={rows ?? (error ? [] : null)} rowKey={(r) => r.id} empty={t('Nothing here yet.')} columns={[
        { key: 'name', label: t('Student'), render: (r) => (r.customer ? <><Link href={`/app/customers/${r.customer.id}`}>{r.customer.name}</Link><div className="text-xs text-muted-foreground">{t('Try {n}', { n: r.number })}</div></> : r.staff ? <>{r.staff}<div className="text-xs text-muted-foreground">{t('Staff')} · {t('Try {n}', { n: r.number })}</div></> : '—') },
        { key: 'state', label: t('Status'), render: (r) => <PaperState r={r} /> },
        { key: 'score', label: t('Marks'), align: 'right', render: (r) => (r.status === 'checked' ? score(r) : '—') },
        { key: 'at', label: t('Handed in'), render: (r) => (r.submittedAt ? istWhen(r.submittedAt) : '—') },
        { key: 'go', label: '', align: 'right', render: (r) => r.status !== 'open' && <Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>{r.status === 'submitted' ? t('Check') : t('Open')}</Button> },
      ]} />
    </Card>
  );
}

type Marks = Record<string, { marks: string; note: string }>;
const start = (a: PaperData): Marks => Object.fromEntries(a.questions.map((q) => [q.id, { marks: a.marks[q.id]?.marks === null || a.marks[q.id]?.marks === undefined ? '' : String(a.marks[q.id].marks), note: a.marks[q.id]?.note ?? '' }]));

function Paper({ path, id, run, onBack }: { path: string; id: string; run: Run; onBack: () => void }) {
  const { data: a, error } = useApi<PaperData>(`${path}/attempts/${id}`);
  return <>
    <div className="mb-3"><Button size="sm" variant="ghost" onClick={onBack}>← {t('All papers')}</Button></div>
    {a ? <Marking key={a.id} path={`${path}/attempts/${id}`} a={a} run={run} onBack={onBack} /> : <Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message>}
  </>;
}

function Marking({ path, a, run, onBack }: { path: string; a: PaperData; run: Run; onBack: () => void }) {
  const { me } = useShell();
  const [m, setM] = useState(() => start(a));
  const [remark, setRemark] = useState(a.remark ?? '');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [helped, setHelped] = useState(false);
  const before = start(a);
  const set = (q: string, v: Partial<Marks[string]>) => setM({ ...m, [q]: { ...m[q], ...v } });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy('save');
    const marks = Object.fromEntries(Object.entries(m).filter(([q, v]) => v.marks !== '' && (v.marks !== before[q].marks || v.note !== before[q].note)).map(([q, v]) => [q, { marks: Number(v.marks), note: v.note }]));
    if (await run(() => api(`${path}/marks`, { method: 'PUT', body: { marks, remark } }), t('Saved.'))) onBack(); else setBusy('');
  };
  const suggest = async () => {
    setBusy('ai'); setErr('');
    try { const r = await api<{ marks: Record<string, { marks: number; note: string }> }>(`${path}/suggest`, { method: 'POST' }); setM({ ...m, ...Object.fromEntries(Object.entries(r.marks).map(([q, v]) => [q, { marks: String(v.marks), note: v.note }])) }); setHelped(true); } catch (x) { setErr(errorText(x)); }
    setBusy('');
  };
  const written = a.questions.some((q) => q.type === 'long' && !isBlank(a.answers[q.id]));
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <Card className="m-0" title={a.customer?.name ?? a.staff ?? t('Student')} actions={<><PaperState r={a} />{written && me.features.includes('module.ai') && <Button size="sm" variant="outline" disabled={!!busy} onClick={suggest}>{busy === 'ai' ? t('Reading…') : t('Suggest marks with AI')}</Button>}</>}>
        <p className="m-0 text-sm text-muted-foreground">{t('Try {n}', { n: a.number })} · {a.submittedAt && istWhen(a.submittedAt)}{a.status === 'checked' && ` · ${score(a)}`}</p>
        <Message kind="error">{err}</Message>
        {helped && <p className="m-0 mt-2 text-sm">{t('These marks are only a suggestion. Read them, change what is wrong, then save.')}</p>}
      </Card>
      {a.questions.map((q, i) => {
        const x = a.answers[q.id], mark = a.marks[q.id], fs = a.files.filter((f) => f.questionId === q.id);
        return (
          <Card key={q.id} className="m-0">
            <div className="grid gap-4 md:grid-cols-[1fr_15rem]">
              <div className="min-w-0 text-sm">
                <p className="m-0 font-medium break-words whitespace-pre-wrap">{i + 1}. {q.text}</p>
                <div className="mt-2 rounded-md bg-secondary px-3 py-2 break-words whitespace-pre-wrap">{q.options ? q.options.filter((o) => x?.choice?.includes(o.id)).map((o) => o.text).join(', ') || t('No answer') : x?.text || (!fs.length ? t('No answer') : '')}
                  {fs.map((f) => <div key={f.id}><button type="button" className="link-btn" onClick={() => downloadFile(`${path}/files/${f.id}`, f.name).catch((e) => setErr(errorText(e)))}>{f.name}</button></div>)}
                </div>
                {!byPerson(q) && <p className="m-0 mt-2 text-xs text-muted-foreground">{t('Right answer')}: {rightAnswer(q)}</p>}
                {q.explain && <p className="m-0 mt-1 text-xs text-muted-foreground">{q.explain}</p>}
              </div>
              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-sm"><Input type="number" step="0.01" min={-q.marks} max={q.marks} className="w-24" aria-label={t('Marks for question {n}', { n: i + 1 })} value={m[q.id].marks} onChange={(e) => set(q.id, { marks: e.target.value })} />/ {q.marks}{mark?.right === true && <Badge tone="ok">{t('Right')}</Badge>}{mark?.right === false && <Badge tone="bad">{t('Wrong')}</Badge>}</label>
                <textarea className="input" rows={2} maxLength={1000} placeholder={t('Note for the student')} aria-label={t('Note for the student')} value={m[q.id].note} onChange={(e) => set(q.id, { note: e.target.value })} />
              </div>
            </div>
          </Card>
        );
      })}
      <Card className="m-0">
        <textarea className="input" rows={2} maxLength={2000} placeholder={t('Remark on the whole paper (optional)')} aria-label={t('Remark on the whole paper (optional)')} value={remark} onChange={(e) => setRemark(e.target.value)} />
        <div className="mt-3 flex flex-wrap items-center gap-3"><Button type="submit" disabled={!!busy}>{busy === 'save' ? t('Saving…') : t('Save marks')}</Button><span className="text-xs text-muted-foreground">{t('The student sees the result when every question has marks.')}</span></div>
      </Card>
    </form>
  );
}
