'use client';

import { useState } from 'react';
import { bytesText, FOLDER_LEVELS } from '@ubos/shared';
import { askText } from '@/components/Dialogs';
import { Button, Card, DataTable, Field, Input, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { files, FILES_API, useFilesChanged, type FilesHome, type Found, type Say } from '@/lib/files';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { FileWindow } from './FileWindow';
import { FolderButton } from './FolderButton';

/** The top folders, a search over all of them, and what changed last. */
export function FilesStart({ home, open, say }: { home: FilesHome; open: (folder: string) => void; say: Say }) {
  const [text, setText] = useState(''), [asked, setAsked] = useState(''), [file, setFile] = useState<string | null>(null);
  const changed = useFilesChanged(), found = useApi<Found>(asked ? `${FILES_API}/search?${new URLSearchParams({ text: asked })}` : null);
  const add = async () => { const name = await askText(t('Name of the new folder')); if (!name) return; try { const { id } = await files<{ id: string }>('/folders', 'POST', { name }); changed({ leaving: true }); open(id); } catch (e) { say({ kind: 'error', text: errorText(e) }); } };
  const fileName = (f: { id: string; name: string; bytes: number; changedAt: string; top?: string }) => <><button type="button" className="cursor-pointer break-words border-0 [font-family:inherit] bg-transparent p-0 text-left font-medium text-primary hover:underline" onClick={() => setFile(f.id)}>{f.name}</button><span className="block text-xs text-muted-foreground">{f.top && `${f.top} · `}{bytesText(f.bytes)}</span></>;
  const columns = [{ key: 'name', label: t('Name'), render: fileName }, { key: 'at', label: t('Last changed'), render: (f: { changedAt: string }) => istWhen(f.changedAt) }];
  return (
    <>
      <form role="search" className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setAsked(text.trim()); }}>
        <Field label={t('Find a file or folder')} className="min-w-0 flex-1"><Input type="search" minLength={2} maxLength={100} value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) setAsked(''); }} /></Field>
        <Button type="submit" variant="outline">{t('Search')}</Button>
      </form>
      {asked ? (
        <Card title={t('Found')}>
          <Message kind="error">{found.error?.message}</Message>
          {found.data && <div className="flex flex-col gap-3">{found.data.folders.map((f) => <FolderButton key={f.id} name={f.name} note={f.top === f.name ? undefined : f.top} onClick={() => open(f.id)} />)}<DataTable rows={found.data.files} rowKey={(f) => f.id} empty={found.data.folders.length ? t('No files with this name.') : t('Nothing found.')} columns={columns} /></div>}
        </Card>
      ) : (
        <>
          <Card title={t('Folders')} actions={<Button size="sm" onClick={() => void add()}>{t('New folder')}</Button>}>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {home.folders.map((f) => <FolderButton key={f.id} name={f.mine ? t('My files') : f.name} onClick={() => open(f.id)} note={`${t('{n} files', { n: f.files })} · ${f.mine ? t('Only you') : f.shared ? `${f.owner} · ${t(FOLDER_LEVELS[f.level])}` : t('Not shared yet')}`} />)}
            </div>
          </Card>
          {home.recent.length > 0 && <Card title={t('Changed last')}><DataTable rows={home.recent} rowKey={(f) => f.id} columns={columns} /></Card>}
        </>
      )}
      {file && <FileWindow id={file} say={say} onClose={() => setFile(null)} onChange={(gone) => changed({ gone })} />}
    </>
  );
}
