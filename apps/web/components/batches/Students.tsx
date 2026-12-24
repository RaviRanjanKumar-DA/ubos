'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { dayText, type Batch, type Student } from '@/lib/batches';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';
import { Badge, Button, Card, DataTable, Empty, Field, Input, Message } from '@/components/ui';

/** Who is in the batch, their parent, attendance and own fee. */
export function Students({ batch, reload }: { batch: Batch; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Student | null>(null);
  const [left, setLeft] = useState(false);
  const path = `/api/v1/batches/${batch.id}/students`;
  const gone = batch.students.filter((s) => s.leftOn).length;
  const rows = batch.students.filter((s) => left || !s.leftOn);
  return (
    <Card title={t('Students')} actions={batch.canManage && !adding && <Button size="sm" onClick={() => setAdding(true)}>{t('Add students')}</Button>}>
      {adding && <AddStudents batch={batch} path={path} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); reload(); }} />}
      {open && <StudentForm key={open.id} batch={batch} student={open} path={`${path}/${open.id}`} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
      <DataTable rows={rows} rowKey={(s) => s.id} empty={t('No students yet. Add the people who study in this batch.')} columns={[
        { key: 'roll', label: t('Roll no'), render: (s) => s.rollNo },
        { key: 'name', label: t('Student'), render: (s) => <>{s.customerId ? <Link className="font-medium" href={`/app/customers/${s.customerId}`}>{s.name}</Link> : s.name}{s.leftOn && <div><Badge tone="grey">{t('Left on {date}', { date: dayText(s.leftOn) })}</Badge></div>}</> },
        ...(batch.canManage ? [{ key: 'parent', label: t('Parent'), render: (s: Student) => (s.parent ? <>{s.parent.name}<div className="text-xs break-all text-muted-foreground">{[s.parent.mobile, s.parent.email].filter(Boolean).join(' · ')}</div>{!s.parent.canMessage && <Badge tone="warn">{t('Messages off')}</Badge>}</> : <Badge tone="warn">{t('No parent yet')}</Badge>) }] : []),
        { key: 'att', label: t('Attendance'), align: 'right', render: (s) => (s.attendance.percent === null ? '—' : `${s.attendance.percent}%`) },
        ...(batch.canManage && batch.feeKind !== 'none' ? [{ key: 'fee', label: t('Fee'), align: 'right' as const, render: (s: Student) => { const p = s.feePaise ?? batch.feePaise ?? 0; return p ? inr(p) : t('Free'); } }] : []),
        ...(batch.canManage ? [{ key: 'go', label: '', align: 'right' as const, render: (s: Student) => <Button size="sm" variant="outline" onClick={() => setOpen(s)}>{t('Change')}</Button> }] : []),
      ]} />
      {gone > 0 && <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={left} onChange={(e) => setLeft(e.target.checked)} />{t('Show {n} who left', { n: gone })}</label>}
    </Card>
  );
}

interface Candidate { id: string; code: string; name: string; city: string | null; hasCourse: boolean }
function AddStudents({ batch, path, onClose, onAdded }: { batch: Batch; path: string; onClose: () => void; onAdded: () => void }) {
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, error } = useApi<Candidate[]>(`/api/v1/batches/${batch.id}/candidates${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
  const chosen = Object.keys(pick);
  const toggle = (c: Candidate) => { const { [c.id]: had, ...rest } = pick; setPick(had ? rest : { ...pick, [c.id]: c.name }); };
  const add = async () => { setBusy(true); setErr(''); try { await api(path, { method: 'POST', body: { customerIds: chosen } }); onAdded(); } catch (x) { setErr(t(errorText(x))); setBusy(false); } };
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-md border border-solid border-border p-3">
      <Input type="search" autoFocus aria-label={t('Search name, mobile, email or customer ID')} placeholder={t('Search name, mobile, email or customer ID')} value={q} onChange={(e) => setQ(e.target.value)} />
      <Message kind="error">{err || error?.message}</Message>
      {data && !data.length && <Empty>{q ? t('Nobody found. Add the person as a lead first.') : t('Nobody else has this course yet. Search to add any customer.')}</Empty>}
      <ul className="m-0 max-h-72 list-none divide-y divide-border overflow-y-auto p-0">
        {data?.map((c) => <li key={c.id}><label className="flex cursor-pointer items-center gap-3 py-2 text-sm"><input type="checkbox" checked={!!pick[c.id]} onChange={() => toggle(c)} /><span className="min-w-0 flex-1">{c.name}<span className="block text-xs text-muted-foreground">{[c.code, c.city].filter(Boolean).join(' · ')}</span></span>{c.hasCourse ? <Badge tone="ok">{t('Has the course')}</Badge> : <Badge tone="grey">{t('No course access')}</Badge>}</label></li>)}
      </ul>
      {!!chosen.length && <div className="text-xs text-muted-foreground">{t('Chosen')}: {Object.values(pick).join(', ')}</div>}
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={!chosen.length || busy} onClick={add}>{t('Add {n} to the batch', { n: chosen.length })}</Button><Button size="sm" variant="ghost" onClick={onClose}>{t('Cancel')}</Button></div>
    </div>
  );
}

function StudentForm({ batch, student: s, path, onClose, onSaved }: { batch: Batch; student: Student; path: string; onClose: () => void; onSaved: () => void }) {
  const p = s.parent;
  const [f, setF] = useState({ rollNo: String(s.rollNo), fee: s.feePaise === null || s.feePaise === undefined ? '' : String(s.feePaise / 100), joinedOn: s.joinedOn, leftOn: s.leftOn ?? '', name: p?.name ?? '', relation: p?.relation ?? '', mobile: p?.mobile ?? '', email: p?.email ?? '', canMessage: p?.canMessage ?? true, agreed: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (v: Partial<typeof f>) => setF({ ...f, ...v });
  const parentChanged = f.name !== (p?.name ?? '') || f.relation !== (p?.relation ?? '') || f.mobile !== (p?.mobile ?? '') || f.email !== (p?.email ?? '') || f.canMessage !== (p?.canMessage ?? true);
  const noParent = !f.name.trim() && !f.mobile.trim() && !f.email.trim();
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (parentChanged) {
        if (noParent) { if (p) await api(`${path}/parent`, { method: 'DELETE' }); }
        else await api(`${path}/parent`, { method: 'PUT', body: { name: f.name, relation: f.relation.trim() || null, mobile: f.mobile.trim() || null, email: f.email.trim() || null, canMessage: f.canMessage, agreed: f.agreed } });
      }
      const fee = toPaise(f.fee);
      await api(path, { method: 'PATCH', body: { rollNo: Number(f.rollNo), joinedOn: f.joinedOn, leftOn: f.leftOn || null, ...(fee !== (s.feePaise ?? null) ? { feePaise: fee } : {}) } });
      onSaved();
    } catch (x) { setErr(t(errorText(x))); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <form className="modal modal-wide flex flex-col gap-3" role="dialog" aria-modal="true" aria-label={s.name} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2 className="m-0">{s.name}</h2>
        <Message kind="error">{err}</Message>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label={t('Roll no')}><Input type="number" required min={1} value={f.rollNo} onChange={(e) => set({ rollNo: e.target.value })} /></Field>
          {batch.feeKind !== 'none' && <Field label={t('Own fee in ₹')} hint={t('Empty: the fee of the batch. 0: free.')}><Input type="number" min={0} step="0.01" value={f.fee} onChange={(e) => set({ fee: e.target.value })} /></Field>}
          <Field label={t('Joined on')}><Input type="date" required value={f.joinedOn} onChange={(e) => set({ joinedOn: e.target.value })} /></Field>
          <Field label={t('Left on')} hint={t('Fill this when the student leaves.')}><Input type="date" min={f.joinedOn} value={f.leftOn} onChange={(e) => set({ leftOn: e.target.value })} /></Field>
        </div>
        <h3 className="m-0 text-base">{t('Parent')}</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t("Parent's name")}><Input required={!noParent} minLength={2} maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label={t('Relation')}><Input maxLength={40} placeholder={t('Father, mother, guardian')} value={f.relation} onChange={(e) => set({ relation: e.target.value })} /></Field>
          <Field label={t('Mobile')}><Input type="tel" maxLength={20} value={f.mobile} onChange={(e) => set({ mobile: e.target.value })} /></Field>
          <Field label={t('Email')}><Input type="email" maxLength={160} value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.canMessage} onChange={(e) => set({ canMessage: e.target.checked })} />{t('Send messages to this parent')}</label>
        {parentChanged && !noParent && <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-0.5" checked={f.agreed} onChange={(e) => set({ agreed: e.target.checked })} />{t('The parent gave this contact and agreed to get messages about attendance, fees and notices.')}</label>}
        <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button></div>
      </form>
    </div>
  );
}
