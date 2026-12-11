'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr, toPaise } from '@/lib/money';
import { lastMonth, monthLabel, monthOptions } from '@/lib/payroll';

interface Adj { id: string; employeeId: string; kind: 'earning' | 'deduction'; name: string; amountPaise: number; note: string | null; employee: { name: string; employeeCode: string } }

/** One-off pay for a month: bonus, arrears, reimbursement, advance recovery. Locked once that month is approved. */
export function OneOffTab({ version }: { version: number }) {
  const [month, setMonth] = useState(lastMonth());
  const [data, setData] = useState<{ frozen: boolean; rows: Adj[] } | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string; employeeCode: string }[]>([]);
  const [f, setF] = useState({ employeeId: '', kind: 'earning', name: '', amount: '', note: '' });
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<{ frozen: boolean; rows: Adj[] }>(`/api/v1/payroll/adjustments?month=${month}`).then(setData).catch((e) => setErr(errorText(e))); }, [month]);
  useEffect(load, [load, version]);
  useEffect(() => { api<{ id: string; name: string; employeeCode: string }[]>('/api/v1/payroll/employees').then(setPeople).catch(() => {}); }, []);
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { await api('/api/v1/payroll/adjustments', { method: 'POST', body: { employeeId: f.employeeId, month, kind: f.kind, name: f.name, amountPaise: toPaise(f.amount) ?? 0, note: f.note || null } }); setF({ ...f, name: '', amount: '', note: '' }); load(); } catch (x) { setErr(errorText(x)); }
  };
  const remove = async (id: string) => { try { await api(`/api/v1/payroll/adjustments/${id}`, { method: 'DELETE' }); load(); } catch (x) { setErr(errorText(x)); } };
  return (
    <>
      <div className="mb-3 flex items-center gap-2"><span className="small muted">Month</span><Select className="max-w-40" value={month} onChange={(e) => setMonth(e.target.value)} options={monthOptions(24, 2).map((m) => [m, monthLabel(m)])} />{data?.frozen && <Badge tone="grey">Approved, locked</Badge>}</div>
      <Message kind="error">{err}</Message>
      {data && !data.frozen && (
        <Card title={`Add one-off pay for ${monthLabel(month)}`}>
          <form onSubmit={add} className="grid gap-3 md:grid-cols-5">
            <Field label="Employee"><Select required value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })} options={[['', 'Choose…'], ...people.map((p): [string, string] => [p.id, `${p.employeeCode} · ${p.name}`])]} /></Field>
            <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} options={[['earning', 'Pay more (bonus, arrears)'], ['deduction', 'Take back (advance, fine)']]} /></Field>
            <Field label="Name"><Input required minLength={2} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Diwali bonus" /></Field>
            <Field label="Amount (₹)"><Input required type="number" min={1} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <div className="flex items-end"><Button type="submit">Add</Button></div>
          </form>
        </Card>
      )}
      <Card>
        <DataTable rows={data?.rows ?? null} rowKey={(r) => r.id} empty="No one-off pay this month." columns={[
          { key: 'e', label: 'Employee', render: (r) => `${r.employee.employeeCode} · ${r.employee.name}` },
          { key: 'k', label: 'Type', render: (r) => <Badge tone={r.kind === 'earning' ? 'ok' : 'warn'}>{r.kind === 'earning' ? 'Earning' : 'Deduction'}</Badge> },
          { key: 'n', label: 'Name', render: (r) => r.name },
          { key: 'a', label: 'Amount', align: 'right', render: (r) => inr(r.amountPaise, 2) },
          { key: 'x', label: '', render: (r) => (data?.frozen ? null : <Button variant="ghost" size="sm" onClick={() => remove(r.id)}>Remove</Button>) },
        ]} />
      </Card>
    </>
  );
}
