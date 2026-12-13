'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Badge, Button, Card, DataTable, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { RUN_TONE, lastMonth, monthLabel, monthOptions, runLabel, type Run } from '@/lib/payroll';

/** Payroll runs: start a month, open a run. */
export function RunsTab({ canManage, version }: { canManage: boolean; version: number }) {
  const router = useRouter();
  const [rows, setRows] = useState<Run[] | null>(null);
  const [month, setMonth] = useState(lastMonth());
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<Run[]>('/api/v1/payroll/runs').then(setRows).catch((e) => setErr(errorText(e))); }, []);
  useEffect(load, [load, version]);
  const start = async () => {
    setErr('');
    try { const r = await api<{ id: string; missing: { name: string }[] }>('/api/v1/payroll/runs', { method: 'POST', body: { month } }); router.push(`/app/payroll/runs/${r.id}`); } catch (e) { setErr(errorText(e)); }
  };
  return (
    <>
      {canManage && (
        <Card title="Run payroll">
          <div className="flex flex-wrap items-center gap-2">
            <Select className="max-w-48" value={month} onChange={(e) => setMonth(e.target.value)} options={monthOptions(24).slice(1).map((m) => [m, monthLabel(m)])} />
            <Button onClick={start}>Calculate salaries</Button>
            <span className="small muted">Uses each person’s salary, the month’s attendance and leave, and one-off pay. Nothing is paid until someone approves.</span>
          </div>
        </Card>
      )}
      <Message kind="error">{err}</Message>
      <Card>
        <DataTable rows={rows} rowKey={(r) => r.id} empty="No payroll runs yet." columns={[
          { key: 'm', label: 'Month', render: (r) => <Link href={`/app/payroll/runs/${r.id}`}>{monthLabel(r.month)}</Link> },
          { key: 's', label: 'Status', render: (r) => <Badge tone={RUN_TONE[r.status]}>{runLabel(r.status)}</Badge> },
          { key: 'e', label: 'People', align: 'right', render: (r) => `${r.totals.employees}${r.totals.held ? ` (${r.totals.held} held)` : ''}` },
          { key: 'g', label: 'Gross', align: 'right', render: (r) => inr(r.totals.grossPaise) },
          { key: 'n', label: 'Net pay', align: 'right', render: (r) => inr(r.totals.netPaise) },
          { key: 'c', label: 'Cost to company', align: 'right', render: (r) => inr(r.totals.employerCostPaise) },
        ]} />
      </Card>
    </>
  );
}
