'use client';

import { useEffect, useState } from 'react';
import { type Payslip } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { formMonthlyGross, monthLabel, monthOptions, salaryBody, type SalaryForm } from '@/lib/payroll';

const PF: [string, string][] = [['capped', 'Up to the PF wage ceiling (₹25,000)'], ['full', 'On full basic'], ['none', 'No PF']];
const TDS: [string, string][] = [['auto', 'Auto (new regime)'], ['fixed', 'Fixed amount'], ['none', 'No TDS']];

/** Salary structure form with a live full-month preview from the API (same arithmetic as the payroll run). */
export function SalaryEditor({ title, initial, ptStates, onSaved, onClose, save }: {
  title: string; initial: SalaryForm; ptStates: { code: string; name: string }[];
  save: (body: ReturnType<typeof salaryBody>) => Promise<unknown>; onSaved: () => void; onClose: () => void;
}) {
  const [f, setF] = useState(initial);
  const [preview, setPreview] = useState<Payslip | null>(null);
  const [err, setErr] = useState('');
  const set = <K extends keyof SalaryForm>(k: K, v: SalaryForm[K]) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!f.basic) { setPreview(null); return; }
    const t = setTimeout(() => api<Payslip>('/api/v1/payroll/preview', { method: 'POST', body: salaryBody(f) }).then((p) => { setPreview(p); setErr(''); }).catch((e) => { setPreview(null); setErr(errorText(e)); }), 350);
    return () => clearTimeout(t);
  }, [f]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { await save(salaryBody(f)); onSaved(); } catch (x) { setErr(errorText(x)); }
  };

  return (
    <Card title={title} actions={<Button variant="ghost" size="sm" onClick={onClose}>Close</Button>}>
      <form onSubmit={submit} className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid gap-3">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="From month"><Select value={f.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} options={monthOptions(24, 6).map((m) => [m, monthLabel(m)])} /></Field>
            <Field label="Basic (₹ a month)"><Input type="number" min={1} step="0.01" required value={f.basic} onChange={(e) => set('basic', e.target.value)} /></Field>
            <Field label="HRA (₹)"><Input type="number" min={0} step="0.01" value={f.hra} onChange={(e) => set('hra', e.target.value)} /></Field>
            <Field label="Special allowance (₹)"><Input type="number" min={0} step="0.01" value={f.special} onChange={(e) => set('special', e.target.value)} /></Field>
            <Field label="Provident fund"><Select value={f.pf} onChange={(e) => set('pf', e.target.value as SalaryForm['pf'])} options={PF} /></Field>
            <Field label="Professional tax state"><Select value={f.ptState} onChange={(e) => set('ptState', e.target.value)} options={ptStates.map((s) => [s.code, s.name])} /></Field>
            <Field label="Income tax (TDS)"><Select value={f.tds} onChange={(e) => set('tds', e.target.value as SalaryForm['tds'])} options={TDS} /></Field>
            {f.tds === 'fixed' && <Field label="TDS each month (₹)"><Input type="number" min={0} step="0.01" value={f.tdsFixed} onChange={(e) => set('tdsFixed', e.target.value)} /></Field>}
            <label className="flex items-center gap-2 self-end pb-2"><input type="checkbox" checked={f.esi} onChange={(e) => set('esi', e.target.checked)} /> ESI when gross is ₹21,000 or less</label>
          </div>
          <div>
            <div className="mb-1 font-semibold">Other allowances</div>
            {f.others.map((o, i) => (
              <div key={i} className="mb-2 flex gap-2">
                <Input placeholder="Name, e.g. Conveyance" maxLength={60} value={o.name} onChange={(e) => set('others', f.others.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <Input className="max-w-40" type="number" min={0} step="0.01" placeholder="₹" value={o.amount} onChange={(e) => set('others', f.others.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                <Button variant="ghost" size="sm" onClick={() => set('others', f.others.filter((_, j) => j !== i))}>Remove</Button>
              </div>
            ))}
            {f.others.length < 10 && <Button variant="outline" size="sm" onClick={() => set('others', [...f.others, { name: '', amount: '' }])}>+ Allowance</Button>}
          </div>
          <Field label="Note (optional)"><Input maxLength={300} value={f.note} onChange={(e) => set('note', e.target.value)} placeholder="e.g. Annual raise" /></Field>
          <Message kind="error">{err}</Message>
          <div><Button type="submit">Save salary</Button></div>
        </div>
        <aside className="rounded-lg bg-surface-2 p-3 text-sm">
          <div className="mb-2 font-semibold">Full month preview</div>
          <div className="flex justify-between"><span>Monthly gross</span><b>{inr(formMonthlyGross(f), 2)}</b></div>
          {preview ? (
            <>
              {preview.deductions.map((d) => <div key={d.code} className="flex justify-between text-muted"><span>− {d.name}</span><span>{inr(d.amountPaise, 2)}</span></div>)}
              <div className="mt-2 flex justify-between border-t border-line pt-2 text-base font-bold"><span>Take-home</span><span>{inr(preview.netPaise, 2)}</span></div>
              <div className="mt-1 flex justify-between text-muted"><span>Cost to company</span><span>{inr(preview.employerCostPaise, 2)}</span></div>
            </>
          ) : <p className="small muted">Enter the basic to see take-home pay.</p>}
        </aside>
      </form>
    </Card>
  );
}
