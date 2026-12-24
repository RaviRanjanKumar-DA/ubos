'use client';

import { useState } from 'react';
import { countMarks, STUDENT_MARKS, type StudentMark } from '@ubos/shared';
import { api } from '@/lib/api';
import { dayText, type Batch, type DaySheet } from '@/lib/batches';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { Badge, Button, Card, Empty, Input, Message } from '@/components/ui';

const TONE: Record<StudentMark, string> = { present: 'border-ok bg-ok-bg text-ok', late: 'border-warn bg-warn-bg text-warn', absent: 'border-bad bg-bad-bg text-bad', leave: 'border-border bg-secondary text-foreground' };

/** One day's attendance: everyone starts as present, so only the others need a tap. */
export function Attendance({ batch, onSaved }: { batch: Batch; onSaved: () => void }) {
  const [date, setDate] = useState(batch.today);
  const { data, error, refetch } = useApi<DaySheet>(`/api/v1/batches/${batch.id}/attendance?date=${date}`);
  return (
    <Card title={t('Attendance')} actions={<Input type="date" aria-label={t('Day')} className="w-40" max={batch.today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />}>
      <Message kind="error">{error && t(error.message)}</Message>
      {data && (data.students.length ? <Sheet key={data.date} path={`/api/v1/batches/${batch.id}/attendance`} data={data} onSaved={() => { refetch(); onSaved(); }} /> : <Empty>{t('Nobody was in this batch on this day.')}</Empty>)}
    </Card>
  );
}

function Sheet({ path, data, onSaved }: { path: string; data: DaySheet; onSaved: () => void }) {
  const [marks, setMarks] = useState<Record<string, StudentMark>>(() => Object.fromEntries(data.students.map((s) => [s.id, s.mark ?? 'present'])));
  const [held, setHeld] = useState(data.held);
  const [note, setNote] = useState(data.note ?? '');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const count = countMarks(Object.values(marks));
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ messages: number }>(path, { method: 'PUT', body: { date: data.date, held, note: note.trim() || null, marks: held ? marks : {} } });
      setMsg({ kind: 'notice', text: `${t('Attendance saved.')}${r.messages ? ` ${t('Parents of absent students get a message in 10 minutes. Correct a mistake before that and it is not sent.')}` : ''}` });
      onSaved();
    } catch (x) { setMsg({ kind: 'error', text: t(errorText(x)) }); }
    setBusy(false);
  };
  return (
    <>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <b>{dayText(data.date)}</b>
        {data.taken ? <Badge tone="ok">{t('Taken')}</Badge> : <Badge tone="warn">{t('Not taken yet')}</Badge>}
        {!data.classDay && <Badge tone="grey">{t('Not a class day in the timetable')}</Badge>}
      </div>
      <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={!held} disabled={!data.canSave} onChange={(e) => setHeld(!e.target.checked)} />{t('There was no class on this day')}</label>
      {held && (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {data.students.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0"><span className="mr-2 text-xs text-muted-foreground">{s.rollNo}</span>{s.name}</span>
              <span role="radiogroup" aria-label={s.name} className="flex flex-wrap gap-1">
                {(Object.keys(STUDENT_MARKS) as StudentMark[]).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={marks[s.id] === m} disabled={!data.canSave} onClick={() => setMarks({ ...marks, [s.id]: m })}
                    className={`cursor-pointer rounded-full border border-solid px-3 py-1.5 text-xs disabled:cursor-default ${marks[s.id] === m ? `font-semibold ${TONE[m]}` : 'border-border bg-transparent text-muted-foreground'}`}>{t(STUDENT_MARKS[m])}</button>))}
              </span>
            </li>
          ))}
        </ul>)}
      <Input className="mt-3" maxLength={200} disabled={!data.canSave} aria-label={t('Note for this day')} placeholder={t('Note for this day')} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {data.canSave ? <Button disabled={busy} onClick={save}>{busy ? t('Saving…') : t('Save attendance')}</Button> : <span className="text-sm text-muted-foreground">{t('This day is closed for changes. Ask a manager.')}</span>}
        {held && <span className="text-sm text-muted-foreground">{t('{here} here, {absent} absent, {leave} on leave', { here: count.present + count.late, absent: count.absent, leave: count.leave })}</span>}
      </div>
    </>
  );
}
