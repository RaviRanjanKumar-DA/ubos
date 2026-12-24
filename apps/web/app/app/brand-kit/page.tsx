'use client';

import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { CardTab } from '@/components/brand/CardTab';
import { ContactForm } from '@/components/brand/ContactForm';
import { LetterTab } from '@/components/brand/LetterTab';
import { LogoTab } from '@/components/brand/LogoTab';
import { NamesTab } from '@/components/brand/NamesTab';
import { Empty, Message, PageHeader, Tabs } from '@/components/ui';
import { brand, type Kit, type KitView } from '@/lib/brand';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

const TABS = ['name', 'logo', 'card', 'letter'] as const;
type TabKey = (typeof TABS)[number];

/** Brand kit (8.8): a name, a logo, a visiting card and a letterhead that match. */
export default function BrandKitPage() {
  const { me, can } = useShell();
  const canManage = can('business.manage');
  const [tab, setTab] = useState<TabKey>('logo');
  const [view, setView] = useState<KitView | null>(null);
  const [name, setName] = useState<Partial<Kit>>({});
  const [picks, setPicks] = useState(0); // a newly picked name starts the logo tab afresh
  const [err, setErr] = useState('');
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('tab') as TabKey; if (TABS.includes(q)) setTab(q); }, []);
  const load = useCallback(() => brand<KitView>().then((v) => { setView(v); setName({}); setErr(''); }).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load]);
  const person = { name: me.user.name, title: '', phone: view?.kit.contact.phone ?? '', email: me.user.email };
  return (
    <>
      <PageHeader title={t('Brand kit')} note={t('A name, a logo, a visiting card and a letterhead that go together.')} />
      <Message kind="error">{err}</Message>
      <Tabs value={tab} onChange={setTab} items={[...(canManage ? [['name', t('Name')] as [TabKey, string]] : []), ['logo', t('Logo')], ['card', t('Visiting card')], ['letter', t('Letterhead')]]} />
      {!view ? !err && <Empty>{t('Loading…')}</Empty> : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {tab === 'name' && canManage && <NamesTab kit={view.kit} aiOn={view.aiOn} onPick={(i, about) => { setName({ name: i.name, tagline: i.tagline, about }); setPicks(picks + 1); setTab('logo'); }} />}
          {tab === 'logo' && <LogoTab key={picks} view={view} name={name} canManage={canManage} canPortal={can('portal.manage')} reload={load} />}
          {tab === 'card' && <CardTab view={view} me={person} canManage={canManage} reload={load} />}
          {tab === 'letter' && <LetterTab view={view} me={me.user.name} canManage={canManage} reload={load} />}
          {(tab === 'card' || tab === 'letter') && <ContactForm view={view} canManage={canManage} reload={load} />}
        </div>
      )}
    </>
  );
}
