'use client';

import { useState } from 'react';
import { atLeast } from '@ubos/shared';
import { Button, Empty } from '@/components/ui';
import { FILES_API, type FilesHome, type FolderView } from '@/lib/files';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { FolderButton } from './FolderButton';
import { Popup } from './Popup';

/** Pick a folder by walking into it. Only folders this person may change are offered. `skip` is the folder being moved. */
export function MoveTo({ title, skip, onPick, onClose }: { title: string; skip?: string; onPick: (folderId: string) => void; onClose: () => void }) {
  const [at, setAt] = useState<string | null>(null);
  const home = useApi<FilesHome>(at ? null : FILES_API).data, here = useApi<FolderView>(at ? `${FILES_API}/folders/${at}` : null).data;
  const list = (at ? here?.folders : home?.folders.filter((f) => atLeast(f.level, 'edit')))?.filter((f) => f.id !== skip);
  return (
    <Popup title={title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {at && here && <div className="flex flex-wrap items-center gap-2 text-sm"><Button size="sm" variant="ghost" onClick={() => setAt(here.path.at(-2)?.id ?? null)}>{t('Back')}</Button><b className="min-w-0 break-words">{here.path.map((p) => p.name).join(' / ')}</b></div>}
        <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">{list?.map((f) => <FolderButton key={f.id} name={f.name} onClick={() => setAt(f.id)} />)}{list && !list.length && <Empty>{t('No folder inside.')}</Empty>}</div>
        {at && <div><Button onClick={() => onPick(at)}>{t('Move here')}</Button></div>}
      </div>
    </Popup>
  );
}
