'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, DataTable, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { emptySalaryForm, monthLabel, monthOptions, salaryForm, type SalaryForm } from '@/lib/payroll';
import { SalaryEditor } from './SalaryEditor';

interface Emp { id: string; name: string; employeeCode: string; designation: string | null; status: string; hasBank: boolean; hasPan: boolean; structure: { id: string; effectiveFrom: string; monthlyGrossPaise: number } | null }
type Structure = Parameters<typeof salaryForm>[0] & { id: string; createdAt: string };

/** Salary structures: who earns what from which month. */
export function SalariesTab({ ptStates, defaultPt, version }: { ptStates: { code: string; name: string }[]; defaultPt: string; version: number }) {
  const thisMonth = monthOptions(0)[0];
  const [month, setMonth] = useState(thisMonth);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Emp[] | null>(null);
  const [edit, setEdit] = useState<{ emp: Emp; form: SalaryForm; history: Structure[] } | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<Emp[]>(`/api/v1/payroll/employees?month=${month}`).then(setRows).catch((e) => setErr(errorText(e))); }, [month]);
  useEffect(load, [load, version]);
  const open = async (emp: Emp) => {
    setErr('');
    try {
      const h = await api<{ structures: Structure[] }>(`/api/v1/payroll/employees/${emp.id}/structures`);
      const latest = h.structures[0];
      setEdit({ emp, form: latest ? salaryForm(latest, month) : emptySalaryForm(month, defaultPt), history: h.structures });
    } catch (e) { setErr(errorText(e)); }
  };
  const shown = rows?.filter((r) => !q.trim() || `${r.name} ${r.employeeCode}`.toLowerCase().includes(q.trim().toLowerCase())) ?? null;
  return (
    <>
      <Message kind="error">{err}</Message>
      {edit && (
        <>
          <SalaryEditor key={edit.emp.id} title={`Salary of ${edit.emp.name} (${edit.emp.employeeCode})`} initial={edit.form} ptStates={ptStates}
            save={(body) => api(`/api/v1/payroll/employees/${edit.emp.id}/structure`, { method: 'PUT', body })} onSaved={() => { setEdit(null); load(); }} onClose={() => setEdit(null)} />
          {edit.history.length > 0 && <Card title="Salary history"><DataTable rows={edit.history} rowKey={(s) => s.id} columns={[
            { key: 'f', label: 'From', render: (s) => monthLabel(s.effectiveFrom) },
            { key: 'b', label: 'Basic', align: 'right', render: (s) => inr(s.basicPaise) },
            { key: 'g', label: 'Monthly gross', align: 'right', render: (s) => inr(s.basicPaise + s.hraPaise + s.specialPaise + s.others.reduce((n, o) => n + o.amountPaise, 0)) },
            { key: 'n', label: 'Note', render: (s) => s.note ?? '' },
          ]} /></Card>}
        </>
      )}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2"><span className="small muted whitespace-nowrap">Salary in</span><Select className="max-w-40" value={month} onChange={(e) => setMonth(e.target.value)} options={monthOptions(24, 6).map((m) => [m, monthLabel(m)])} /></div>
          <Input className="max-w-64" placeholder="Name or code" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <DataTable rows={shown} rowKey={(r) => r.id} empty="No employees. Add people under Employees first." columns={[
          { key: 'c', label: 'Code', render: (r) => r.employeeCode },
          { key: 'n', label: 'Name', render: (r) => <><b>{r.name}</b>{r.designation && <div className="small muted">{r.designation}</div>}</> },
          { key: 'g', label: 'Monthly gross', align: 'right', render: (r) => (r.structure ? inr(r.structure.monthlyGrossPaise) : <Badge tone="warn">Not set</Badge>) },
          { key: 'f', label: 'Since', render: (r) => (r.structure ? monthLabel(r.structure.effectiveFrom) : '—') },
          { key: 'd', label: 'Bank / PAN', render: (r) => <span className="flex gap-1">{r.hasBank ? <Badge tone="ok">Bank</Badge> : <Badge tone="bad">No bank</Badge>}{r.hasPan ? <Badge tone="ok">PAN</Badge> : <Badge tone="grey">No PAN</Badge>}</span> },
          { key: 'a', label: '', render: (r) => <Button variant="outline" size="sm" onClick={() => open(r)}>{r.structure ? 'Change' : 'Set salary'}</Button> },
        ]} />
      </Card>
    </>
  );
}
