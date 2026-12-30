'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { bytesText } from '@ubos/shared';
import { Bin } from '@/components/files/Bin';
import { FilesAdmin } from '@/components/files/FilesAdmin';
import { FilesStart } from '@/components/files/FilesStart';
import { FolderPage } from '@/components/files/FolderPage';
import { Message, PageHeader, Tabs } from '@/components/ui';
import { FILES_API, type FilesHome } from '@/lib/files';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

/** Files and folders of the team (8.29). The open folder stands in the address, so a link to it can be sent to a colleague. */
function Files() {
  const folder = useSearchParams().get('folder'), router = useRouter();
  const { data: d, error } = useApi<FilesHome>(folder ? null : FILES_API);
  const [tab, setTab] = useState<'files' | 'bin' | 'admin'>('files'), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const open = (id: string | null) => router.push(id ? `/app/files?folder=${id}` : '/app/files');
  const space = d?.space, full = space?.limitGb ? space.limitGb * 1024 ** 3 : 0;
  return (
    <>
      <PageHeader title={t('Files')} note={t('Papers of the whole team in one place, with the right people, older versions and a bin.')} />
      <Message kind="error">{error?.message}</Message>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {folder && <FolderPage key={folder} id={folder} open={open} say={setMsg} />}
      {!folder && d && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Tabs value={tab} onChange={(v) => { setTab(v); setMsg(null); }} items={[['files', t('Folders')], ['bin', t('Bin')], ...(d.canManage ? [['admin', t('For the administrator')] as ['admin', string]] : [])]} />
          {tab === 'files' && <FilesStart home={d} open={open} say={setMsg} />}
          {tab === 'bin' && <Bin say={setMsg} />}
          {tab === 'admin' && <FilesAdmin setting={d.setting} say={setMsg} />}
          {space && <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{full > 0 && <progress className="h-2 w-40" max={full} value={space.usedBytes} aria-label={t('Space used')} />}{full ? t('{used} of {all} used, with older versions and the bin', { used: bytesText(space.usedBytes), all: bytesText(full) }) : t('{used} used, with older versions and the bin', { used: bytesText(space.usedBytes) })}</p>}
        </div>
      )}
    </>
  );
}
export default function FilesPage() { return <Suspense><Files /></Suspense>; }
