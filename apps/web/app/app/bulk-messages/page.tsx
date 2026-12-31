'use client';

import { Suspense, useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { BulkForm } from '@/components/bulk-messages/BulkForm';
import { BulkList } from '@/components/bulk-messages/BulkList';
import { BulkReport } from '@/components/bulk-messages/BulkReport';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Button, Message, PageHeader } from '@/components/ui';
import { BULK_API, type BulkDetail, type BulkOptions } from '@/lib/bulk-messages';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

/** Bulk messages (8.40): one message to many people on WhatsApp, SMS or email. `?id=` opens one, `?id=new` starts one. */
function BulkMessages() {
  const { version, me } = useShell(), here = !!me?.currentWorkspaceId, router = useRouter(), id = useSearchParams().get('id');
  const [stamp, setStamp] = useState(0), [visit, setVisit] = useState(0), [note, setNote] = useState('');
  const options = useApi<BulkOptions>(here ? `${BULK_API}/options` : null, { deps: [version] });
  const one = useApi<BulkDetail>(here && id && id !== 'new' ? `${BULK_API}/${id}` : null, { deps: [version, visit] }), d = one.data;
  const { refetch } = one, reload = useCallback(() => { void refetch(); }, [refetch]);
  const open = (x: string | null) => { setNote(''); setStamp((n) => n + 1); setVisit((n) => n + 1); router.push(x ? `/app/bulk-messages?id=${x}` : '/app/bulk-messages'); };
  const head = <PageHeader title={t('Bulk messages')} note={t('Reminders, class messages, offers and news to many people at once, on WhatsApp, SMS or email.')} actions={here && !id ? <Button onClick={() => open('new')}>{t('New message')}</Button> : undefined} />;
  if (!here) return <>{head}<PickWorkspace text={t('Bulk messages belong to one business line.')} /></>;
  const form = (draft: BulkDetail | null) => options.data && <BulkForm key={draft?.id ?? 'new'} draft={draft} o={options.data} onSaved={() => setStamp((n) => n + 1)} onClose={() => open(null)} onStarted={(x, text) => { setNote(text); setStamp((n) => n + 1); if (x === id) reload(); else router.push(`/app/bulk-messages?id=${x}`); }} />;
  return (
    <>
      {head}
      <Message kind="error">{options.error?.message ?? (id ? one.error?.message : undefined)}</Message>
      <Message>{note}</Message>
      {!id && options.data && <BulkList stamp={stamp} onOpen={open} />}
      {id === 'new' && form(null)}
      {id && id !== 'new' && d && (d.canEdit ? form(d) : <BulkReport d={d} reload={reload} onOpen={open} onClose={() => open(null)} />)}
    </>
  );
}

export default function BulkMessagesPage() { return <Suspense fallback={null}><BulkMessages /></Suspense>; }
