'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { AutoReplies } from '@/components/whatsapp-crm/AutoReplies';
import { ChatLinks } from '@/components/whatsapp-crm/ChatLinks';
import { NumberCard } from '@/components/whatsapp-crm/NumberCard';
import { Report } from '@/components/whatsapp-crm/Report';
import { Templates } from '@/components/whatsapp-crm/Templates';
import { Message, PageHeader, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';

const TABS = ['report', 'templates', 'replies', 'links', 'number'] as const;
type Tab = (typeof TABS)[number];
const LABEL: Record<Tab, string> = { report: 'Report', templates: 'Templates', replies: 'Automatic replies', links: 'Links and QR', number: 'Number and profile' };

/** WhatsApp CRM (8.41 to 8.43): everything around the chats. `?tab=` opens a part. */
function WhatsAppCrm() {
  const router = useRouter(), { can } = useShell(), asked = useSearchParams().get('tab') as Tab | null, tab: Tab = asked && TABS.includes(asked) ? asked : 'report';
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const go = (x: Tab) => { setMsg(null); router.replace(`/app/whatsapp?tab=${x}`); };
  return (
    <>
      <PageHeader title={t('WhatsApp CRM')} note={t('Templates, automatic replies, links, your number and the numbers of your chats.')} actions={<div className="flex flex-wrap gap-2"><Link className="btn sm outline" href="/app/inbox">{t('Open the chats')}</Link>{can('feature:svc.bulk_messages') && <Link className="btn sm outline" href="/app/bulk-messages">{t('Bulk messages')}</Link>}</div>} />
      <Tabs value={tab} onChange={go} items={TABS.map((x) => [x, t(LABEL[x])] as [Tab, string])} />
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {tab === 'report' && <Report />}
      {tab === 'templates' && <Templates say={setMsg} />}
      {tab === 'replies' && <AutoReplies say={setMsg} />}
      {tab === 'links' && <ChatLinks say={setMsg} onNumber={() => go('number')} />}
      {tab === 'number' && <NumberCard say={setMsg} />}
    </>
  );
}

export default function WhatsAppCrmPage() { return <Suspense fallback={null}><WhatsAppCrm /></Suspense>; }
