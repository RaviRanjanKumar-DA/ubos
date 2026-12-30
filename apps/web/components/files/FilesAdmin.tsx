'use client';

import { useState } from 'react';
import { bytesText, FILES } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable, Field, Input } from '@/components/ui';
import { errorText } from '@/lib/download';
import { files, FILES_API, useFilesChanged, type AdminFolder, type FileSettings, type Say } from '@/lib/files';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

/** For the administrator: links for outside, and folders whose owner has left. */
export function FilesAdmin({ setting, say }: { setting: FileSettings; say: Say }) {
  const changed = useFilesChanged(), { data } = useApi<AdminFolder[]>(`${FILES_API}/all`);
  const [on, setOn] = useState(setting.linksOn), [days, setDays] = useState(String(setting.linkMaxDays)), [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>, done: string) => { setBusy(true); try { await job(); say({ kind: 'notice', text: done }); } catch (e) { say({ kind: 'error', text: errorText(e) }); } changed(); setBusy(false); };
  const take = async (f: AdminFolder) => { if (await askConfirm(t('Become the owner of “{name}”? The owner until now is told, and this is written in the audit log.', { name: f.name }), t('Become the owner'))) void run(() => files(`/all/${f.id}/take-over`), t('You are now the owner of this folder.')); };
  return (
    <>
      <Card title={t('Links for people outside')}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run(() => files('/setting', 'PUT', { linksOn: on, linkMaxDays: Number(days) }), t('Saved.')); }}>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={on} onChange={(e) => setOn(e.target.checked)} />{t('People may make links to files for somebody outside. When this is off, links made earlier stop too.')}</label>
          <Field label={t('A link works for at most (days)')} hint={t('Counts for new links.')} className="max-w-xs"><Input type="number" required min={1} max={FILES.maxLinkDays} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <div><Button type="submit" disabled={busy}>{t('Save')}</Button></div>
        </form>
      </Card>
      <Card title={t('All folders')}>
        <p className="mt-0 text-sm text-muted-foreground">{t('Only names and sizes. To look inside a folder that is not shared with you, become its owner first. “My files” of a person shows here once they have left.')}</p>
        <DataTable rows={data} rowKey={(f) => f.id} empty={t('No folders yet.')} columns={[
          { key: 'name', label: t('Folder'), render: (f) => <span className="break-words">{f.personal ? t('My files') : f.name}</span> },
          { key: 'owner', label: t('Owner'), render: (f) => <>{f.owner} {f.left && <Badge tone="warn">{t('Has left')}</Badge>}</> },
          { key: 'size', label: t('Files'), align: 'right', render: (f) => <span className="whitespace-nowrap">{f.files} · {bytesText(f.bytes)}</span> },
          { key: 'do', label: <span className="sr-only">{t('Actions')}</span>, align: 'right', render: (f) => <Button size="sm" variant="ghost" disabled={busy} onClick={() => void take(f)}>{t('Become the owner')}</Button> },
        ]} />
      </Card>
    </>
  );
}
