'use client';

import { useState } from 'react';
import { bytesText, FILES } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable } from '@/components/ui';
import { errorText } from '@/lib/download';
import { files, FILES_API, useFilesChanged, type BinRow, type Say } from '@/lib/files';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';

export function Bin({ say }: { say: Say }) {
  const changed = useFilesChanged(), { data } = useApi<BinRow[]>(`${FILES_API}/bin`), [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>, done: string) => { setBusy(true); try { await job(); say({ kind: 'notice', text: done }); } catch (e) { say({ kind: 'error', text: errorText(e) }); } changed(); setBusy(false); };
  const erase = async (r: BinRow) => { if (await askConfirm(t('Delete “{name}” for good? Nothing can bring it back.', { name: r.name }), t('Delete for good'))) void run(() => files(`/bin/${r.kind}/${r.id}`, 'DELETE'), t('Deleted for good.')); };
  return (
    <Card title={t('Bin')}>
      <p className="mt-0 text-sm text-muted-foreground">{t('Deleted files stay here for {n} days and still use space.', { n: FILES.binDays })}</p>
      <DataTable rows={data} rowKey={(r) => r.kind + r.id} empty={t('The bin is empty.')} columns={[
        { key: 'name', label: t('Name'), render: (r) => <><span className="break-words">{r.name}</span> {r.kind === 'folder' && <Badge tone="grey">{t('Folder')}</Badge>}<span className="block text-xs text-muted-foreground">{t('Deleted by {name}', { name: r.by })}, {istWhen(r.at)}{r.bytes > 0 && ` · ${bytesText(r.bytes)}`}</span></> },
        { key: 'goes', label: t('Erased on'), render: (r) => istWhen(r.goesOn) },
        { key: 'do', label: <span className="sr-only">{t('Actions')}</span>, align: 'right', render: (r) => <span className="flex flex-wrap justify-end gap-1"><Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => files(`/bin/${r.kind}/${r.id}/restore`), t('It is back in its place.'))}>{t('Bring back')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void erase(r)}>{t('Delete for good')}</Button></span> },
      ]} />
    </Card>
  );
}
