'use client';

import { useMemo, useState } from 'react';
import { incentiveFor, isValueMetric, planProblems, type IncentiveMetric } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr, toPaise } from '@/lib/money';
import { metricValue, slabBody, slabForm, type PlanRow, type SlabForm } from '@/lib/incentives';

interface Options { people: { id: string; name: string }[]; workspaces: { id: string; name: string }[]; metrics: { key: string; label: string }[] }

/** Create or change a plan, its slabs and who is on it with their monthly targets. Preview uses the same shared arithmetic as the run. */
export function PlanEditor({ plan, options, meId, onSaved, onClose }: { plan: PlanRow | null; options: Options; meId: string; onSaved: () => void; onClose: () => void }) {
  const [f, setF] = useState({ name: plan?.name ?? '', workspaceId: plan?.workspaceId ?? '', metric: (plan?.metric ?? 'won_value') as IncentiveMetric, mode: plan?.mode ?? 'whole', cap: plan?.capPaise ? String(plan.capPaise / 100) : '' });
  const [slabs, setSlabs] = useState<SlabForm[]>(plan?.slabs.map(slabForm) ?? [slabForm()]);
  const [members, setMembers] = useState(plan?.members.map((m) => ({ userId: m.userId, target: isValueMetric(plan.metric) ? String(m.target / 100) : String(m.target) })) ?? []);
  const [tryValue, setTryValue] = useState('');
  const [err, setErr] = useState('');
  const value = isValueMetric(f.metric);
  const calc = { metric: f.metric, mode: f.mode as 'whole' | 'step', slabs: slabs.map(slabBody), capPaise: toPaise(f.cap) };
  const problems = planProblems(calc);
  const sample = useMemo(() => {
    const target = value ? 100_000_00 : 10;
    const achieved = tryValue ? (value ? toPaise(tryValue) ?? 0 : Number(tryValue)) : target * 1.2;
    return { target, achieved, r: problems.length ? null : incentiveFor(calc, achieved, target) };
  }, [JSON.stringify(calc), tryValue]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try {
      const body = { name: f.name, workspaceId: f.workspaceId || null, metric: f.metric, mode: f.mode, slabs: calc.slabs, capPaise: calc.capPaise };
      const p = plan ? await api<{ id: string }>(`/api/v1/incentives/plans/${plan.id}`, { method: 'PUT', body }) : await api<{ id: string }>('/api/v1/incentives/plans', { method: 'POST', body });
      await api(`/api/v1/incentives/plans/${p.id}/members`, { method: 'PUT', body: { members: members.filter((m) => m.userId).map((m) => ({ userId: m.userId, target: value ? toPaise(m.target) ?? 0 : Math.round(Number(m.target) || 0) })) } });
      onSaved();
    } catch (x) { setErr(errorText(x)); }
  };
  const setSlab = (i: number, k: keyof SlabForm, v: string) => setSlabs(slabs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));

  return (
    <Card title={plan ? `Change ${plan.name}` : 'New incentive plan'} actions={<Button variant="ghost" size="sm" onClick={onClose}>Close</Button>}>
      <form onSubmit={save} className="grid gap-4">
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Name"><Input required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Monthly sales incentive" /></Field>
          <Field label="Paid on"><Select value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value as IncentiveMetric })} options={options.metrics.map((m) => [m.key, m.label])} /></Field>
          <Field label="Deals of"><Select value={f.workspaceId} onChange={(e) => setF({ ...f, workspaceId: e.target.value })} options={[['', 'All business lines'], ...options.workspaces.map((w): [string, string] => [w.id, w.name])]} /></Field>
          <Field label="How slabs pay"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as 'whole' | 'step' })} options={[['whole', 'Highest slab on everything'], ['step', 'Each band at its own rate']]} /></Field>
        </div>
        <div>
          <div className="mb-2 font-semibold">Slabs (by % of monthly target reached)</div>
          {slabs.map((s, i) => (
            <div key={i} className="mb-2 grid grid-cols-2 items-end gap-2 md:grid-cols-5">
              <Field label="From % of target"><Input type="number" min={0} max={1000} step="0.1" disabled={i === 0} value={s.fromPct} onChange={(e) => setSlab(i, 'fromPct', e.target.value)} /></Field>
              {value ? <Field label="Rate (% of value)"><Input type="number" min={0} max={50} step="0.01" value={s.rate} onChange={(e) => setSlab(i, 'rate', e.target.value)} /></Field>
                : <Field label="₹ per deal"><Input type="number" min={0} step="0.01" value={s.perUnit} onChange={(e) => setSlab(i, 'perUnit', e.target.value)} /></Field>}
              <Field label="Bonus on reaching (₹)"><Input type="number" min={0} step="0.01" value={s.bonus} onChange={(e) => setSlab(i, 'bonus', e.target.value)} /></Field>
              {i > 0 && <Button variant="ghost" size="sm" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}>Remove</Button>}
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-3">
            {slabs.length < 12 && <Button variant="outline" size="sm" onClick={() => setSlabs([...slabs, { ...slabForm(), fromPct: String((Number(slabs[slabs.length - 1].fromPct) || 0) + 20) }])}>+ Slab</Button>}
            <Field label="Most paid in a month (₹, optional)"><Input className="max-w-48" type="number" min={1} step="0.01" value={f.cap} onChange={(e) => setF({ ...f, cap: e.target.value })} /></Field>
          </div>
        </div>
        <div className="rounded-lg bg-surface-2 p-3 text-sm">
          {problems.length ? <span className="text-warn">{problems.join('. ')}</span> : sample.r && (
            <div className="flex flex-wrap items-center gap-3">
              <span>Example: target {metricValue(f.metric, sample.target)}, achieved</span>
              <Input className="max-w-36" type="number" min={0} placeholder={value ? String(sample.achieved / 100) : String(sample.achieved)} value={tryValue} onChange={(e) => setTryValue(e.target.value)} />
              <span>→ {sample.r.achievementPct}% of target, incentive <b>{inr(sample.r.amountPaise)}</b>{sample.r.capped ? ' (capped)' : ''}</span>
            </div>
          )}
        </div>
        <div>
          <div className="mb-2 font-semibold">People and monthly targets</div>
          {members.map((m, i) => (
            <div key={i} className="mb-2 flex gap-2">
              <Select className="max-w-72" value={m.userId} onChange={(e) => setMembers(members.map((x, j) => (j === i ? { ...x, userId: e.target.value } : x)))} options={[['', 'Choose…'], ...options.people.filter((p) => p.id !== meId).map((p): [string, string] => [p.id, p.name])]} />
              <Input className="max-w-48" type="number" min={0} step={value ? '0.01' : '1'} placeholder={value ? 'Target ₹ a month' : 'Deals a month'} value={m.target} onChange={(e) => setMembers(members.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))} />
              <Button variant="ghost" size="sm" onClick={() => setMembers(members.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setMembers([...members, { userId: '', target: '' }])}>+ Person</Button>
          <p className="small muted mt-1">You cannot put yourself on a plan; someone else sets your target.</p>
        </div>
        <Message kind="error">{err}</Message>
        <div><Button type="submit" disabled={problems.length > 0}>Save plan</Button></div>
      </form>
    </Card>
  );
}
