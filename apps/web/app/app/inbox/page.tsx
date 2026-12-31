'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { Chats } from '@/components/inbox/Chats';
import { OldBroadcasts, OldTemplates } from '@/components/inbox/OldTemplates';
import { PageHeader, Tabs } from '@/components/ui';
import { FILTERS, type Filter } from '@/lib/chats';
import { t } from '@/lib/i18n';

type Tab = 'chats' | 'templates' | 'broadcasts';

/** The shared Inbox. `?c=` opens a chat, `?filter=waiting` shows who waits. */
function Inbox() {
  const { can } = useShell(), q = useSearchParams(), asked = q.get('filter'), [tab, setTab] = useState<Tab>('chats');
  const canManage = can('crm.whatsapp.broadcast'), crm = can('feature:svc.whatsapp_crm');
  const tabs: [Tab, string][] = [['chats', t('Chats')], ...(crm && canManage ? [] : [['templates', t('Templates')] as [Tab, string]]), ...(canManage ? [['broadcasts', t('Broadcasts')] as [Tab, string]] : [])];
  return (
    <>
      <PageHeader title={t('Inbox')} note={t('Customer chats from WhatsApp, Facebook Messenger, Instagram and your website. A chat becomes a lead when the person shares a mobile number (or you create it), and goes to the lead’s owner.')} actions={crm && canManage ? <Link className="btn sm outline" href="/app/whatsapp">{t('WhatsApp CRM')}</Link> : undefined} />
      {tabs.length > 1 && <Tabs value={tab} onChange={setTab} items={tabs} />}
      {tab === 'chats' && <Chats first={q.get('c')} start={asked && asked in FILTERS ? asked as Filter : 'any'} />}
      {tab === 'templates' && <OldTemplates />}
      {tab === 'broadcasts' && <OldBroadcasts />}
    </>
  );
}

export default function InboxPage() { return <Suspense fallback={null}><Inbox /></Suspense>; }
