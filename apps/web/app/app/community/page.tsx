'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { CommunityForm } from '@/components/community/CommunityForm';
import { Popup } from '@/components/files/Popup';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Badge, Button, Card, DataTable, Message, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

interface List { portal: boolean; communities: { id: string; name: string; isOpen: boolean; members: number; posts: number; reports: number }[]; products: { id: string; name: string }[] }

/** Communities of this business line (8.31). */
export default function CommunityPage() {
  const { me, version } = useShell(), router = useRouter(), [making, setMaking] = useState(false);
  const { data: d, error } = useApi<List>(me.currentWorkspaceId ? '/api/v1/community' : null, { deps: [version] });
  const head = (more?: React.ReactNode) => <PageHeader title={t('Community')} note={t('A place where your customers talk, learn together and take part in challenges. They come in through the customer portal.')} actions={more} />;
  if (!me.currentWorkspaceId) return <>{head()}<PickWorkspace text={t('Communities belong to a business line.')} /></>;
  return (
    <>
      {head(<Button onClick={() => setMaking(true)}>{t('New community')}</Button>)}
      <Message kind="error">{error?.message}</Message>
      {d && !d.portal && <Message kind="notice">{t('The customer portal is off, so nobody can come in.')} <Link href="/app/portal">{t('Turn it on')}</Link></Message>}
      <Card>
        <DataTable rows={d?.communities ?? (error ? [] : null)} rowKey={(c) => c.id} empty={t('No community yet.')} columns={[
          { key: 'name', label: t('Name'), render: (c) => <Link className="font-medium" href={`/app/community/${c.id}`}>{c.name}</Link> },
          { key: 'state', label: t('Status'), render: (c) => (c.isOpen ? <Badge tone="ok">{t('Open for members')}</Badge> : <Badge tone="warn">{t('Not open yet')}</Badge>) },
          { key: 'members', label: t('Members'), align: 'right', render: (c) => c.members },
          { key: 'posts', label: t('Posts'), align: 'right', render: (c) => c.posts },
          { key: 'reports', label: t('Reported'), align: 'right', render: (c) => (c.reports ? <Badge tone="bad">{c.reports}</Badge> : 0) },
        ]} />
      </Card>
      {making && d && <Popup title={t('New community')} onClose={() => setMaking(false)}><CommunityForm start={{ name: '', about: '', forAll: false, packageIds: [], membersPost: true }} products={d.products} button={t('Make the community')} save={async (s) => { router.push(`/app/community/${(await api<{ id: string }>('/api/v1/community', { method: 'POST', body: s })).id}`); }} /></Popup>}
    </>
  );
}
