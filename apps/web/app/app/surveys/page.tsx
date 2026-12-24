'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { newSurvey, SurveyForm } from '@/components/surveys/SurveyForm';
import { Badge, Button, Card, DataTable, Message, PageHeader } from '@/components/ui';

interface Row { id: string; name: string; question: string; isActive: boolean; openLink: boolean; automatic: boolean; answers: number; average: number | null; toFollowUp: number }

export default function SurveysPage() {
  const { version } = useShell();
  const router = useRouter();
  const [making, setMaking] = useState(false);
  const { data, error } = useApi<{ canManage: boolean; rows: Row[] }>('/api/v1/surveys', { deps: [version] });
  return (
    <>
      <PageHeader title={t('Surveys & ratings')} note={t('Ask customers how it went, and act on low ratings.')} actions={data?.canManage && !making && <Button onClick={() => setMaking(true)}>{t('New survey')}</Button>} />
      <Message kind="error">{error?.message}</Message>
      {making ? <SurveyForm initial={newSurvey()} onSaved={(id) => router.push(`/app/surveys/${id}`)} onCancel={() => setMaking(false)} /> : (
        <Card>
          <DataTable rows={data?.rows} rowKey={(r) => r.id} empty={t('No surveys yet. Make one to start getting ratings.')} columns={[
            { key: 'name', label: t('Survey'), render: (r) => <><Link href={`/app/surveys/${r.id}`}><b>{r.name}</b></Link><div className="text-xs text-muted-foreground">{r.question}</div><div className="mt-1 flex flex-wrap gap-1">{!r.isActive && <Badge tone="grey">{t('Off')}</Badge>}{r.automatic && <Badge>{t('Automatic')}</Badge>}{r.openLink && <Badge>{t('Open link')}</Badge>}{r.toFollowUp > 0 && <Badge tone="bad">{t('{n} to follow up', { n: r.toFollowUp })}</Badge>}</div></> },
            { key: 'avg', label: t('Average'), render: (r) => (r.average === null ? '–' : <span className="whitespace-nowrap"><b>{r.average}</b> ★</span>) },
            { key: 'n', label: t('Answers'), align: 'right', render: (r) => r.answers },
          ]} />
        </Card>
      )}
    </>
  );
}
