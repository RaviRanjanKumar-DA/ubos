'use client';

import { useState } from 'react';
import Link from 'next/link';
import { atLeast, bytesText, FILES, fileKind } from '@ubos/shared';
import { askConfirm, askText } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { files, FILES_API, useFilesChanged, type FolderView, type Say } from '@/lib/files';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { AccessWindow } from './AccessWindow';
import { FileWindow } from './FileWindow';
import { FolderButton } from './FolderButton';
import { MoveTo } from './MoveTo';
import { Uploads } from './Uploads';

/** Inside one folder: the way back up, folders, files, adding and sharing. */
export function FolderPage({ id, open, say }: { id: string; open: (folder: string | null) => void; say: Say }) {
  const changed = useFilesChanged(), { data: d, error } = useApi<FolderView>(`${FILES_API}/folders/${id}`);
  const [file, setFile] = useState<string | null>(null), [win, setWin] = useState<'access' | 'move' | null>(null), [busy, setBusy] = useState(false);
  if (!d) return <Message kind="error">{error?.message}</Message>;
  const edit = atLeast(d.level, 'edit'), top = d.path.length === 1, manage = atLeast(d.level, 'manage') && !d.mine, up = d.path.at(-2)?.id ?? null;
  const run = async (job: () => Promise<unknown>, done?: string, leave = false) => { setBusy(true); say(null); try { await job(); if (done) say({ kind: 'notice', text: done }); changed({ leaving: leave }); if (leave) open(up); } catch (e) { say({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const add = async () => { const name = await askText(t('Name of the new folder')); if (name) void run(() => files(`/folders/${id}/folders`, 'POST', { name })); };
  const rename = async () => { const name = await askText(t('New name'), d.name); if (name && name !== d.name) void run(() => files(`/folders/${id}`, 'PATCH', { name })); };
  const remove = async () => { if (await askConfirm(t('Delete this folder and everything in it? It stays in the bin for {n} days.', { n: FILES.binDays }), t('Delete'))) void run(() => files(`/folders/${id}`, 'DELETE'), t('The folder is in the bin.'), true); };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <nav aria-label={t('Folder path')} className="flex flex-wrap items-center gap-1 text-sm">
        <Link href="/app/files">{t('Files')}</Link>
        {d.path.map((p, n) => <span key={p.id} className="min-w-0 break-words"> / {n === d.path.length - 1 ? <b aria-current="page">{p.id === d.rootId && d.mine ? t('My files') : p.name}</b> : <Link href={`/app/files?folder=${p.id}`}>{p.id === d.rootId && d.mine ? t('My files') : p.name}</Link>}</span>)}
      </nav>
      {edit && <Uploads key={id} folder={d} onArrived={() => changed()} />}
      <div className="flex flex-wrap gap-2">
        {edit && <Button size="sm" variant="outline" disabled={busy} onClick={() => void add()}>{t('New folder')}</Button>}
        {top && manage && <Button size="sm" variant="outline" onClick={() => setWin('access')}>{t('Who may open it')}</Button>}
        {(top ? manage : edit) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void rename()}>{t('Rename')}</Button>}
        {!top && edit && <Button size="sm" variant="ghost" onClick={() => setWin('move')}>{t('Move to another folder')}</Button>}
        {(top ? manage : edit) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove()}>{t('Delete')}</Button>}
        {!edit && <Badge tone="grey">{t('You can only look and download here')}</Badge>}
      </div>
      {d.folders.length > 0 && <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 lg:grid-cols-3">{d.folders.map((f) => <FolderButton key={f.id} name={f.name} onClick={() => open(f.id)} />)}</div>}
      <Card>
        <DataTable rows={d.files} rowKey={(f) => f.id} empty={d.folders.length ? t('No files directly in this folder.') : t('This folder is still empty.')} columns={[
          { key: 'name', label: t('Name'), render: (f) => <><button type="button" className="cursor-pointer break-words border-0 [font-family:inherit] bg-transparent p-0 text-left font-medium text-primary hover:underline" onClick={() => setFile(f.id)}>{f.name}</button>{f.links > 0 && <> <Badge tone="warn">{t('Open for people outside')}</Badge></>}<span className="block text-xs text-muted-foreground">{t(fileKind(f.name))}{f.version > 1 && ` · ${t('Version {n}', { n: f.version })}`}</span></> },
          { key: 'by', label: t('Last changed'), render: (f) => <>{f.by}<span className="block text-xs text-muted-foreground">{istWhen(f.changedAt)}</span></> },
          { key: 'bytes', label: t('Size'), align: 'right', render: (f) => <span className="whitespace-nowrap">{bytesText(f.bytes)}</span> },
        ]} />
      </Card>
      {file && <FileWindow id={file} say={say} onClose={() => setFile(null)} onChange={(gone) => changed({ gone })} />}
      {win === 'access' && <AccessWindow id={id} name={d.name} say={say} onClose={() => { changed(); setWin(null); }} />}
      {win === 'move' && <MoveTo title={t('Move “{name}” to', { name: d.name })} skip={id} onClose={() => setWin(null)} onPick={(folderId) => { setWin(null); void run(() => files(`/folders/${id}/move`, 'POST', { folderId }), t('Moved.')); }} />}
    </div>
  );
}
