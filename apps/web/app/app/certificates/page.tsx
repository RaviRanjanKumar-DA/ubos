'use client';

import { useState } from 'react';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { Designs } from '@/components/certificates/Designs';
import { Give, type Options } from '@/components/certificates/Give';
import { Given } from '@/components/certificates/Given';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Message, PageHeader, Tabs } from '@/components/ui';

type Tab = 'given' | 'give' | 'designs';

export default function CertificatesPage() {
  const { version, me } = useShell();
  const [tab, setTab] = useState<Tab | null>(null);
  const { data, error, refetch } = useApi<Options>('/api/v1/certificates/options', { enabled: !!me.currentWorkspaceId, deps: [version] });
  const now: Tab = tab ?? (data && !data.designs.length ? 'designs' : 'given');
  const head = <PageHeader title={t('Certificates')} note={t('Give certificates for courses and events. Anyone can check one with its QR code.')} />;
  if (!me.currentWorkspaceId) return <>{head}<PickWorkspace text={t('Certificates belong to a business line.')} /></>;
  return (
    <>
      {head}
      <Tabs<Tab> value={now} onChange={setTab} items={[['given', t('Given')], ['give', t('Give certificates')], ['designs', t('Designs')]]} />
      <Message kind="error">{error?.message}</Message>
      {data && now === 'given' && <Given key={version} />}
      {data && now === 'give' && <Give key={version} opts={data} />}
      {data && now === 'designs' && <Designs designs={data.designs} organization={data.organization} hasLogo={data.hasLogo} onChange={() => refetch()} />}
    </>
  );
}
