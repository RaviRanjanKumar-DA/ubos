'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { CANDIDATE_STAGES, jobYears, type CandidateStage } from '@ubos/shared';
import { Badge, DataTable, Tabs } from '@/components/ui';
import { dayText } from '@/lib/business';
import { t } from '@/lib/i18n';
import { istDay, istWhen } from '@/lib/ist';
import { STAGE_TONE, type CandidateRow } from '@/lib/recruitment';

const SOURCE: Record<string, string> = { page: 'Jobs page', manual: 'Direct', referral: 'Recommended by someone' };

export function CandidateList({ rows }: { rows: CandidateRow[] }) {
  const [stage, setStage] = useState<CandidateStage | 'all'>('all');
  const items = useMemo(() => (['all', ...Object.keys(CANDIDATE_STAGES)] as (CandidateStage | 'all')[]).map((s) => [s, s === 'all' ? rows.length : rows.filter((r) => r.stage === s).length] as const).filter(([s, n]) => s === 'all' || n), [rows]);
  const shown = stage === 'all' ? rows : rows.filter((r) => r.stage === stage);
  return (
    <>
      {rows.length > 0 && <Tabs value={stage} onChange={setStage} items={items.map(([s, n]) => [s, `${s === 'all' ? t('All') : t(CANDIDATE_STAGES[s])} (${n})`])} />}
      <DataTable rows={shown} rowKey={(c) => c.id} empty={t('Nobody yet. Share the page of the job, or add someone yourself.')} columns={[
        { key: 'name', label: t('Name'), render: (c) => <><Link href={`/app/recruitment/candidates/${c.id}`} className="font-medium">{c.name}</Link><div className="text-xs text-muted-foreground">{[c.city, jobYears(c.years, c.years) && t('{n} years', { n: c.years! }), !c.resume && t('no résumé')].filter(Boolean).join(' · ')}</div></> },
        { key: 'stage', label: t('Step'), render: (c) => <Badge tone={STAGE_TONE[c.stage]}>{t(CANDIDATE_STAGES[c.stage])}</Badge> },
        { key: 'next', label: t('Next interview'), render: (c) => (c.next ? istWhen(c.next) : '—') },
        { key: 'rating', label: t('Stars'), render: (c) => (c.rating ? `${c.rating} ★` : '—') },
        { key: 'source', label: t('Came through'), render: (c) => t(SOURCE[c.source] ?? 'Direct') },
        { key: 'on', label: t('Applied on'), render: (c) => dayText(istDay(new Date(c.createdAt))) },
      ]} />
    </>
  );
}
