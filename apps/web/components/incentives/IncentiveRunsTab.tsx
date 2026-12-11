'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Badge, Button, Card, DataTable, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { RUN_TONE, lastMonth, monthLabel, monthOptions, runLabel } from '@/lib/payroll';

interface Run { id: string; month: string; status: keyof typeof RUN_TONE; totalPaise: number; statements: number }

export function IncentiveRunsTab({ version }: { version: number }) {
  const router = useRouter();
  const [rows, setRows] = useState<Run[] | null>(null);
  const [month, setMonth] = useState(lastMonth());
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<Run[]>('/api/v1/incentives/runs').then(setRows).catch((e) => setErr(errorText(e))); }, []);
  useEffect(load, [load, version]);
  const start = async () => { setErr(''); try { const r = await api<{ id: string }>('/api/v1/incentives/runs', { method: 'POST', body: { month } }); router.push(`/app/incentives/runs/${r.id}`); } catch (e) { setErr(errorText(e)); } };
  return (
    <>
      <Card title="Work out incentives">
        <div className="flex flex-wrap items-center gap-2">
          <Select className="max-w-48" value={month} onChange={(e) => setMonth(e.target.value)} options={monthOptions(24).slice(1).map((m) => [m, monthLabel(m)])} />
          <Button onClick={start}>Calculate</Button>
          <span className="small muted">After approval, incentives are added to that month’s payroll as one-off pay.</span>
        </div>
      </Card>
      <Message kind="error">{err}</Message>
      <Card>
        <DataTable rows={rows} rowKey={(r) => r.id} empty="No incentive runs yet." columns={[
          { key: 'm', label: 'Month', render: (r) => <Link href={`/app/incentives/runs/${r.id}`}>{monthLabel(r.month)}</Link> },
          { key: 's', label: 'Status', render: (r) => <Badge tone={RUN_TONE[r.status]}>{runLabel(r.status)}</Badge> },
          { key: 'p', label: 'Statements', align: 'right', render: (r) => r.statements },
          { key: 't', label: 'Total incentive', align: 'right', render: (r) => inr(r.totalPaise) },
        ]} />
      </Card>
    </>
  );
}
