'use client';

import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Badge, Button, Card, Empty, Message, PageHeader, Tabs } from '@/components/ui';
import { DomainCard } from '@/components/website/DomainCard';
import { LookTab } from '@/components/website/LookTab';
import { PagesTab } from '@/components/website/PagesTab';
import { StartSite } from '@/components/website/StartSite';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { website, type WebsiteData } from '@/lib/website-admin';

const TABS = ['pages', 'look', 'domain'] as const;
type TabKey = (typeof TABS)[number];

/** The full website of a business line (8.9). */
export default function WebsitePage() {
  const { me, version } = useShell();
  const [tab, setTab] = useState<TabKey>('pages');
  const [data, setData] = useState<WebsiteData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('tab') as TabKey; if (TABS.includes(q)) setTab(q); }, []);
  const load = useCallback(() => website<WebsiteData>().then((d) => { setData(d); setErr(''); }).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { setData(null); if (me.currentWorkspaceId) load(); }, [load, version, me.currentWorkspaceId]);
  if (!me.currentWorkspaceId) return <><PageHeader title={t('Website')} /><PickWorkspace text={t('Each business line has its own website.')} /></>;
  const site = data?.site;
  const set = async (patch: object) => { try { await website('', 'PATCH', patch); await load(); } catch (e) { setErr(errorText(e)); } };
  return (
    <>
      <PageHeader title={<>{t('Website')} {site && <Badge tone={site.isPublished ? 'ok' : 'grey'}>{t(site.isPublished ? 'Live' : 'Draft')}</Badge>}</>} note={t('A full website with pages, photos and your own domain. Enquiries become leads.')}
        actions={site && (
          <>
            {site.isPublished && <a className="btn outline" href={site.url} target="_blank" rel="noopener">{t('Open website')}</a>}
            <Button variant={site.isPublished ? 'outline' : 'primary'} onClick={() => set({ isPublished: !site.isPublished })}>{t(site.isPublished ? 'Take offline' : 'Publish')}</Button>
          </>
        )} />
      <Message kind="error">{err}</Message>
      {!data ? !err && <Empty>{t('Loading…')}</Empty> : !site ? <StartSite data={data} reload={load} /> : (
        <>
          <Tabs value={tab} onChange={setTab} items={[['pages', t('Pages')], ['look', t('Look and contact')], ['domain', t('Domain')]]} />
          {tab === 'pages' && <PagesTab data={data} reload={load} />}
          {tab === 'look' && <LookTab site={site} reload={load} />}
          {tab === 'domain' && (
            <div className="flex max-w-3xl flex-col gap-4">
              <DomainCard kind="website" targetId={site.id} />
              <Card title={t('Visitors')}>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={site.countVisitors} onChange={(e) => set({ countVisitors: e.target.checked })} /> <span>{t('Count visitors on my own domain and show on a lead which pages the person read (Website visitors)')}</span></label>
              </Card>
            </div>
          )}
        </>
      )}
    </>
  );
}
