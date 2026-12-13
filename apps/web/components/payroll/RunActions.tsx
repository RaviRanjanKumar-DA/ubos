'use client';

import { useState } from 'react';
import { Button, Field, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { downloadFile, errorText } from '@/lib/download';
import type { RunDetail } from '@/lib/payroll';

/** Buttons for a run: recalculate, approve, files, mark paid, cancel. The server checks every rule again. */
export function RunActions({ run, canManage, canApprove, onDone }: { run: RunDetail; canManage: boolean; canApprove: boolean; onDone: () => void }) {
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<'' | 'paid' | 'cancel'>('');
  const [text, setText] = useState('');
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); setMode(''); setText(''); onDone(); } catch (e) { setErr(errorText(e)); } };
  const file = (kind: string, name: string) => act(() => downloadFile(`/api/v1/payroll/runs/${run.id}/${kind}`, `${name}-${run.month}.csv`));
  const live = run.status === 'approved' || run.status === 'paid';
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {canManage && run.status === 'draft' && <Button variant="outline" onClick={() => act(() => api(`/api/v1/payroll/runs/${run.id}/recalculate`, { method: 'POST' }))}>Recalculate</Button>}
        {run.status === 'draft' && canApprove && <Button disabled={!run.canApprove} title={run.canApprove ? '' : 'Someone other than the preparer must approve'} onClick={() => act(() => api(`/api/v1/payroll/runs/${run.id}/approve`, { method: 'POST' }))}>Approve</Button>}
        {live && canApprove && <Button variant="outline" onClick={() => file('bank-file.csv', 'salary-bank-transfer')}>Bank file</Button>}
        {run.status === 'approved' && canApprove && <Button onClick={() => setMode('paid')}>Mark paid</Button>}
        <Button variant="ghost" onClick={() => file('register.csv', 'salary-register')}>Salary register</Button>
        <Button variant="ghost" onClick={() => file('statutory.csv', 'pf-esi-pt-tds')}>PF / ESI / PT / TDS</Button>
        {canManage && (run.status === 'draft' || (run.status === 'approved' && canApprove)) && <Button variant="danger" onClick={() => setMode('cancel')}>Cancel run</Button>}
      </div>
      {run.status === 'draft' && canApprove && !run.canApprove && run.requireSecondApprover && <span className="small muted">You prepared this run, so someone else has to approve it.</span>}
      {mode && (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/v1/payroll/runs/${run.id}/${mode}`, { method: 'POST', body: mode === 'paid' ? { paymentRef: text || undefined } : { reason: text } })); }}>
          <Field label={mode === 'paid' ? 'Bank reference (UTR), optional' : 'Why cancel?'}><Input autoFocus required={mode === 'cancel'} minLength={mode === 'cancel' ? 3 : 0} maxLength={mode === 'paid' ? 60 : 300} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <Button type="submit" variant={mode === 'cancel' ? 'danger' : 'primary'}>{mode === 'paid' ? 'Mark paid' : 'Cancel run'}</Button>
          <Button variant="ghost" onClick={() => setMode('')}>Back</Button>
        </form>
      )}
      <Message kind="error">{err}</Message>
    </div>
  );
}
