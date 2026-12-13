'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Stat, StatRow } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { StatementItems } from '@/components/incentives/StatementItems';
import { api } from '@/lib/api';
import { downloadFile, errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { metricValue, type Statement } from '@/lib/incentives';
import { RUN_TONE, runLabel } from '@/lib/payroll';

interface Detail { id: string; month: string; monthName: string; status: keyof typeof RUN_TONE; preparedBy: string | null; approvedBy: string | null; cancelReason: string | null; canApprove: boolean; requireSecondApprover: boolean; totalPaise: number; statements: Statement[] }

export default function IncentiveRunPage() {
  const { id } = useParams<{ id: string }>();
  const { can, version } = useShell();
  const [run, setRun] = useState<Detail | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<Detail>(`/api/v1/incentives/runs/${id}`).then(setRun).catch((e) => setErr(errorText(e))); }, [id]);
  useEffect(load, [load, version]);
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); setCancelling(false); load(); } catch (e) { setErr(errorText(e)); } };
  if (!run) return err ? <Message kind="error">{err}</Message> : <p className="muted">Loading…</p>;
  const manage = can('incentive.manage'), approve = can('incentive.approve');
  const post = (path: string, body?: unknown) => () => api(`/api/v1/incentives/runs/${id}/${path}`, { method: 'POST', body });
  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3">Incentives {run.monthName}<Badge tone={RUN_TONE[run.status]}>{runLabel(run.status)}</Badge></span>}
        note={<>Prepared by {run.preparedBy ?? '—'}{run.approvedBy ? ` · approved by ${run.approvedBy}` : ''}{run.cancelReason ? ` · cancelled: ${run.cancelReason}` : ''}{manage && <> · <Link href="/app/incentives">All runs</Link></>}</>}
        actions={<>
          {manage && run.status === 'draft' && <Button variant="outline" onClick={() => act(post('recalculate'))}>Recalculate</Button>}
          {approve && run.status === 'draft' && <Button disabled={!run.canApprove} onClick={() => act(post('approve'))}>Approve</Button>}
          {approve && run.status === 'approved' && <Button onClick={() => act(post('paid'))}>Mark paid</Button>}
          {manage && <Button variant="ghost" onClick={() => act(() => downloadFile(`/api/v1/incentives/runs/${id}/statement.csv`, `incentives-${run.month}.csv`))}>CSV</Button>}
          {manage && (run.status === 'draft' || (run.status === 'approved' && approve)) && <Button variant="danger" onClick={() => setCancelling(true)}>Cancel run</Button>}
        </>}
      />
      {approve && run.status === 'draft' && !run.canApprove && <Message>Someone other than the person who prepared this run has to approve it.</Message>}
      {cancelling && (
        <Card><form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); act(post('cancel', { reason })); }}>
          <Field label="Why cancel?"><Input autoFocus required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Button type="submit" variant="danger">Cancel run</Button><Button variant="ghost" onClick={() => setCancelling(false)}>Back</Button>
        </form></Card>
      )}
      <Message kind="error">{err}</Message>
      <StatRow>
        <Stat label="Statements" value={run.statements.length} />
        <Stat label="Total incentive" value={inr(run.totalPaise)} />
        <Stat label="Added to payroll" value={run.statements.filter((s) => s.adjustmentId).length} />
        <Stat label="Paid outside payroll" value={run.statements.filter((s) => s.payrollNote).length} />
      </StatRow>
      <Card>
        <DataTable rows={run.statements} rowKey={(s) => s.id} empty="Nobody is on a plan yet." columns={[
          { key: 'p', label: 'Person', render: (s) => <><b>{s.name}</b><div className="small muted">{s.planName}</div></> },
          { key: 't', label: 'Target', align: 'right', render: (s) => (s.target ? metricValue(s.metric, s.target) : '—') },
          { key: 'a', label: 'Achieved', align: 'right', render: (s) => <>{metricValue(s.metric, s.achieved)}{s.achievementPct !== null && <div className="small muted">{s.achievementPct}%</div>}</> },
          { key: 'i', label: 'Incentive', align: 'right', render: (s) => <><b>{inr(s.amountPaise)}</b>{s.capped && <div className="small text-warn">capped</div>}</> },
          { key: 'y', label: 'Payroll', render: (s) => (s.adjustmentId ? <Badge tone="ok">Added</Badge> : s.payrollNote ? <span className="small muted">{s.payrollNote}</span> : '') },
          { key: 'd', label: '', render: (s) => <Button variant="ghost" size="sm" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Hide' : `Deals (${s.items.length})`}</Button> },
        ]} />
        {open && <div className="mt-3"><StatementItems s={run.statements.find((s) => s.id === open)!} /></div>}
      </Card>
    </>
  );
}
