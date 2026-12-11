'use client';

import { useEffect, useState } from 'react';
import { Badge, Card, DataTable, Message, PageHeader } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { metricLabel, metricValue } from '@/lib/incentives';

interface Mine {
  month: string;
  plans: { planId: string; name: string; metric: string; target: number; achieved: number; achievementPct: number | null; amountPaise: number; capped: boolean; nextSlabPct: number | null; deals: number }[];
  statements: { id: string; planName: string; metric: string; achieved: number; achievementPct: number | null; amountPaise: number; monthName: string; run: { status: string } }[];
}

/** A salesperson’s own incentive: live progress this month and approved months. */
export default function MyIncentivesPage() {
  const { version } = useShell();
  const [d, setD] = useState<Mine | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Mine>('/api/v1/incentives/me').then(setD).catch((e) => setErr(errorText(e))); }, [version]);
  return (
    <>
      <PageHeader title="My incentives" note="How this month is going on your plans, and what was approved before. This month’s figure is an estimate until the month is closed and approved." />
      <Message kind="error">{err}</Message>
      {d && !d.plans.length && <Card><p className="small muted m-0">You are not on an incentive plan yet.</p></Card>}
      <div className="mb-4 grid gap-3 md:grid-cols-2">
        {d?.plans.map((p) => {
          const pct = Math.min(100, p.achievementPct ?? 0);
          return (
            <Card key={p.planId} title={p.name} actions={<Badge tone="grey">{metricLabel(p.metric)}</Badge>}>
              <div className="flex items-end justify-between"><div><div className="small muted">So far this month</div><div className="text-2xl font-bold">{metricValue(p.metric, p.achieved)}</div></div><div className="text-right"><div className="small muted">Incentive so far</div><div className="text-2xl font-bold text-brand">{inr(p.amountPaise)}</div></div></div>
              {p.target > 0 && (
                <>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-brand-50"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
                  <div className="small muted mt-1 flex justify-between"><span>{p.achievementPct}% of {metricValue(p.metric, p.target)}</span>{p.nextSlabPct !== null && <span>Next slab at {p.nextSlabPct}%</span>}</div>
                </>
              )}
            </Card>
          );
        })}
      </div>
      <Card title="Approved months">
        <DataTable rows={d?.statements ?? null} rowKey={(s) => s.id} empty="Nothing approved yet." columns={[
          { key: 'm', label: 'Month', render: (s) => s.monthName },
          { key: 'p', label: 'Plan', render: (s) => s.planName },
          { key: 'a', label: 'Achieved', align: 'right', render: (s) => <>{metricValue(s.metric, s.achieved)}{s.achievementPct !== null && <span className="small muted"> ({s.achievementPct}%)</span>}</> },
          { key: 'i', label: 'Incentive', align: 'right', render: (s) => <b>{inr(s.amountPaise)}</b> },
          { key: 's', label: '', render: (s) => <Badge tone={s.run.status === 'paid' ? 'ok' : 'brand'}>{s.run.status === 'paid' ? 'Paid' : 'Approved'}</Badge> },
        ]} />
      </Card>
    </>
  );
}
