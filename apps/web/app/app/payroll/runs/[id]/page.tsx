'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, Button, Card, DataTable, Message, PageHeader, Stat, StatRow } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { RunActions } from '@/components/payroll/RunActions';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { RUN_TONE, runLabel, type PayslipRow, type RunDetail } from '@/lib/payroll';

/** One payroll run: totals, every payslip, hold or release, and the approval steps. */
export default function PayrollRunPage() {
  const { id } = useParams<{ id: string }>();
  const { can, version } = useShell();
  const canManage = can('payroll.manage'), canApprove = can('payroll.approve');
  const [run, setRun] = useState<RunDetail | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<RunDetail>(`/api/v1/payroll/runs/${id}`).then(setRun).catch((e) => setErr(errorText(e))); }, [id]);
  useEffect(load, [load, version]);
  const hold = async (p: PayslipRow) => {
    setErr('');
    const reason = p.hold ? undefined : window.prompt(`Why hold ${p.name}’s salary? (at least 3 letters)`)?.trim();
    if (!p.hold && (!reason || reason.length < 3)) return;
    try { await api(`/api/v1/payroll/runs/${id}/payslips/${p.id}/hold`, { method: 'PUT', body: p.hold ? { hold: false } : { hold: true, reason } }); load(); } catch (e) { setErr(errorText(e)); }
  };
  if (!run) return <>{err ? <Message kind="error">{err}</Message> : <p className="muted">Loading…</p>}</>;
  const t = run.totals;
  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3">Payroll {run.monthName}<Badge tone={RUN_TONE[run.status]}>{runLabel(run.status)}</Badge></span>}
        note={<>Prepared by {run.preparedBy ?? '—'}{run.approvedBy ? ` · approved by ${run.approvedBy}` : ''}{run.paidBy ? ` · paid${run.paymentRef ? ` (${run.paymentRef})` : ''}` : ''}{run.cancelReason ? ` · cancelled: ${run.cancelReason}` : ''} · <Link href="/app/payroll">All runs</Link></>}
        actions={<RunActions run={run} canManage={canManage} canApprove={canApprove} onDone={load} />}
      />
      <Message kind="error">{err}</Message>
      <StatRow>
        <Stat label="People" value={t.employees} note={t.held ? `${t.held} on hold` : undefined} />
        <Stat label="Gross" value={inr(t.grossPaise)} />
        <Stat label="Net pay" value={inr(t.netPaise)} note={t.held ? `${inr(t.payNowPaise)} to pay now` : undefined} />
        <Stat label="Cost to company" value={inr(t.employerCostPaise)} />
      </StatRow>
      <Card>
        <DataTable rows={run.payslips} rowKey={(p) => p.id} empty="No payslips. Set salaries first." columns={[
          { key: 'n', label: 'Employee', render: (p) => <><Link href={`/app/payroll/payslips/${p.id}`}><b>{p.name}</b></Link><div className="small muted">{p.employeeCode}{p.designation ? ` · ${p.designation}` : ''}</div></> },
          { key: 'd', label: 'Paid days', align: 'right', render: (p) => <>{p.payableDays}/{p.daysInMonth}{p.lopDays > 0 && <div className="small text-warn">{p.lopDays} LOP</div>}</> },
          { key: 'g', label: 'Gross', align: 'right', render: (p) => inr(p.grossPaise) },
          { key: 'x', label: 'Deductions', align: 'right', render: (p) => inr(p.deductionsPaise) },
          { key: 'net', label: 'Net pay', align: 'right', render: (p) => <b>{inr(p.netPaise)}</b> },
          { key: 'h', label: '', render: (p) => <span className="flex items-center gap-2">{p.hold && <Badge tone="warn">Held</Badge>}{canManage && run.status === 'draft' && <Button variant="ghost" size="sm" onClick={() => hold(p)}>{p.hold ? 'Release' : 'Hold'}</Button>}</span> },
        ]} />
      </Card>
    </>
  );
}
