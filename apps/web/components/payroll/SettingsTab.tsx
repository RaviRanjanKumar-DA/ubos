'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { toPaise } from '@/lib/money';

export interface PayrollSettings {
  daysFrom: 'attendance' | 'leave_only'; ptState: string; pfEmployeeBp: number; pfEmployerBp: number; epsBp: number; pfWageCeilingPaise: number;
  esiEmployeeBp: number; esiEmployerBp: number; esiGrossLimitPaise: number; standardDeductionPaise: number; requireSecondApprover: boolean;
  pfCode: string | null; esiCode: string | null; tan: string | null; payslipNote: string | null;
}
const pct = (bp: number) => String(bp / 100);
const bpOf = (s: string) => Math.round(Number(s) * 100);
const rs = (p: number) => String(p / 100);

/** Organization payroll settings: how paid days are counted, statutory rates (your CA should confirm), codes on payslips. */
export function SettingsTab({ initial, ptStates, canManage, onSaved }: { initial: PayrollSettings; ptStates: { code: string; name: string }[]; canManage: boolean; onSaved: () => void }) {
  const [f, setF] = useState({
    daysFrom: initial.daysFrom, ptState: initial.ptState, requireSecondApprover: initial.requireSecondApprover,
    pfEmployee: pct(initial.pfEmployeeBp), pfEmployer: pct(initial.pfEmployerBp), eps: pct(initial.epsBp), pfCeiling: rs(initial.pfWageCeilingPaise),
    esiEmployee: pct(initial.esiEmployeeBp), esiEmployer: pct(initial.esiEmployerBp), esiLimit: rs(initial.esiGrossLimitPaise), stdDeduction: rs(initial.standardDeductionPaise),
    pfCode: initial.pfCode ?? '', esiCode: initial.esiCode ?? '', tan: initial.tan ?? '', payslipNote: initial.payslipNote ?? '',
  });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try {
      await api('/api/v1/payroll/settings', { method: 'PUT', body: {
        daysFrom: f.daysFrom, ptState: f.ptState, requireSecondApprover: f.requireSecondApprover,
        pfEmployeeBp: bpOf(f.pfEmployee), pfEmployerBp: bpOf(f.pfEmployer), epsBp: bpOf(f.eps), pfWageCeilingPaise: toPaise(f.pfCeiling) ?? 0,
        esiEmployeeBp: bpOf(f.esiEmployee), esiEmployerBp: bpOf(f.esiEmployer), esiGrossLimitPaise: toPaise(f.esiLimit) ?? 0, standardDeductionPaise: toPaise(f.stdDeduction) ?? 0,
        pfCode: f.pfCode || null, esiCode: f.esiCode || null, tan: f.tan || null, payslipNote: f.payslipNote || null,
      } });
      setMsg({ kind: 'notice', text: 'Saved. New and recalculated runs use these settings.' }); onSaved();
    } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); }
  };
  const num = (k: keyof typeof f, label: string, step = '0.01', hint?: string) => <Field label={label} hint={hint}><Input type="number" min={0} step={step} disabled={!canManage} value={f[k] as string} onChange={(e) => set(k, e.target.value)} /></Field>;
  return (
    <form onSubmit={save}>
      <Card title="How salaries are worked out">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Paid days come from"><Select disabled={!canManage} value={f.daysFrom} onChange={(e) => set('daysFrom', e.target.value)} options={[['attendance', 'Attendance register (absent days are unpaid)'], ['leave_only', 'Full month minus leave without pay']]} /></Field>
          <Field label="Default professional tax state"><Select disabled={!canManage} value={f.ptState} onChange={(e) => set('ptState', e.target.value)} options={ptStates.map((s) => [s.code, s.name])} /></Field>
          <label className="flex items-center gap-2 self-end pb-2"><input type="checkbox" disabled={!canManage} checked={f.requireSecondApprover} onChange={(e) => set('requireSecondApprover', e.target.checked)} /> A second person must approve each run</label>
        </div>
      </Card>
      <Card title="Statutory rates" actions={<span className="small muted">Defaults follow FY 2025-26 rules. Ask your CA before changing.</span>}>
        <div className="grid gap-3 md:grid-cols-4">
          {num('pfEmployee', 'Employee PF %')}{num('pfEmployer', 'Employer PF %')}{num('eps', 'Pension (EPS) %')}{num('pfCeiling', 'PF wage ceiling (₹)', '1', '₹25,000 by law since 17 Sep 2026. Older months use ₹15,000.')}
          {num('esiEmployee', 'Employee ESI %')}{num('esiEmployer', 'Employer ESI %')}{num('esiLimit', 'ESI gross limit (₹)', '1')}{num('stdDeduction', 'Standard deduction (₹ a year)', '1')}
        </div>
      </Card>
      <Card title="Shown on payslips and statutory sheets">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="PF establishment code"><Input disabled={!canManage} maxLength={30} value={f.pfCode} onChange={(e) => set('pfCode', e.target.value)} /></Field>
          <Field label="ESI employer code"><Input disabled={!canManage} maxLength={30} value={f.esiCode} onChange={(e) => set('esiCode', e.target.value)} /></Field>
          <Field label="TAN"><Input disabled={!canManage} maxLength={10} value={f.tan} onChange={(e) => set('tan', e.target.value.toUpperCase())} placeholder="ABCD12345E" /></Field>
          <Field label="Note at the bottom of payslips" className="md:col-span-3"><Input disabled={!canManage} maxLength={300} value={f.payslipNote} onChange={(e) => set('payslipNote', e.target.value)} /></Field>
        </div>
      </Card>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {canManage && <Button type="submit">Save settings</Button>}
    </form>
  );
}
