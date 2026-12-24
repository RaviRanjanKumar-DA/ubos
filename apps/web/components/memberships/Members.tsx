'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MEMBERSHIP_EVERY, MEMBERSHIP_STATUSES } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { dayOf, type MemberList, type PlanList } from '@/lib/memberships';
import { Badge, Button, Card, DataTable, Input, Message, Select, Stat, StatRow } from '@/components/ui';
import { AddMember } from './AddMember';

const STATES: [string, string][] = [['', 'Everyone'], ['running', 'Running'], ['failing', 'Payment failing'], ['waiting', 'Waiting for approval'], ['ended', 'Ended']];

export function Members({ data }: { data: PlanList }) {
  const [adding, setAdding] = useState(false);
  const [state, setState] = useState('');
  const [planId, setPlanId] = useState('');
  const [q, setQ] = useState('');
  const query = new URLSearchParams(Object.entries({ state, planId, q: q.trim() }).filter(([, v]) => v)).toString();
  const { data: list, error } = useApi<MemberList>(`/api/v1/memberships${query ? `?${query}` : ''}`);
  const s = list?.stats;
  return (
    <>
      {s && <StatRow><Stat label={t('Members')} value={s.running} /><Stat label={t('Comes in per month')} value={inr(s.perMonthPaise)} /><Stat label={t('Payment failing')} value={s.failing} /><Stat label={t('Left in 30 days')} value={s.leftIn30Days} /></StatRow>}
      {adding && <Card title={t('Add member')} className="mb-4"><AddMember plans={data.plans} onClose={() => setAdding(false)} /></Card>}
      <Card title={t('Members')} actions={data.canWork && data.connected && !!data.plans.length && !adding && <Button size="sm" onClick={() => setAdding(true)}>{t('Add member')}</Button>}>
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          <Input type="search" aria-label={t('Search')} placeholder={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select aria-label={t('Status')} value={state} onChange={(e) => setState(e.target.value)} options={STATES.map(([k, l]): [string, string] => [k, t(l)])} />
          <Select aria-label={t('Plan')} value={planId} onChange={(e) => setPlanId(e.target.value)} options={[['', t('All plans')], ...data.plans.map((p): [string, string] => [p.id, p.name])]} />
        </div>
        <Message kind="error">{error?.message}</Message>
        <DataTable rows={list?.rows ?? (error ? [] : null)} rowKey={(m) => m.id} empty={query ? t('Nobody found.') : t('No members yet.')} columns={[
          { key: 'name', label: t('Member'), render: (m) => <><Link className="font-medium" href={`/app/memberships/${m.id}`}>{m.customer?.name ?? '—'}</Link><div className="text-xs text-muted-foreground">{m.plan}</div></> },
          { key: 'status', label: t('Status'), render: (m) => <Badge tone={MEMBERSHIP_STATUSES[m.status].tone}>{t(MEMBERSHIP_STATUSES[m.status].label)}</Badge> },
          { key: 'price', label: t('Price'), render: (m) => <>{inr(m.pricePaise)}<div className="text-xs text-muted-foreground">{t(MEMBERSHIP_EVERY[m.every].label)}</div></> },
          { key: 'n', label: t('Payments'), align: 'right', render: (m) => m.paidCount },
          { key: 'next', label: t('Next payment'), render: (m) => (m.nextChargeAt ? dayOf(m.nextChargeAt) : '—') },
        ]} />
      </Card>
    </>
  );
}
