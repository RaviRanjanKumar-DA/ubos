'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Card, DataTable, Message, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';

interface Row { id: string; month: string; monthName: string; grossPaise: number; deductionsPaise: number; netPaise: number; hold: boolean; run: { status: string } }

/** An employee’s own payslips (approved runs only). */
export default function MyPayslipsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Row[]>('/api/v1/me/payslips').then(setRows).catch((e) => { setRows([]); setErr(errorText(e)); }); }, []);
  return (
    <>
      <PageHeader title="My payslips" note="Your salary slips appear here once payroll for the month is approved." />
      <Message kind="error">{err}</Message>
      <Card>
        <DataTable rows={rows} rowKey={(r) => r.id} empty="No payslips yet." columns={[
          { key: 'm', label: 'Month', render: (r) => <Link href={`/app/my-payslips/${r.id}`}>{r.monthName}</Link> },
          { key: 'g', label: 'Gross', align: 'right', render: (r) => inr(r.grossPaise) },
          { key: 'd', label: 'Deductions', align: 'right', render: (r) => inr(r.deductionsPaise) },
          { key: 'n', label: 'Net pay', align: 'right', render: (r) => <b>{inr(r.netPaise)}</b> },
          { key: 's', label: '', render: (r) => (r.hold ? <Badge tone="warn">On hold</Badge> : r.run.status === 'paid' ? <Badge tone="ok">Paid</Badge> : <Badge>Approved</Badge>) },
        ]} />
      </Card>
    </>
  );
}
