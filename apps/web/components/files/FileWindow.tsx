'use client';

import { useState } from 'react';
import { atLeast, bytesText, FILES } from '@ubos/shared';
import { askConfirm, askText } from '@/components/Dialogs';
import { Button, DataTable, Message, Tabs } from '@/components/ui';
import { errorText } from '@/lib/download';
import { downloadShared, files, FILES_API, type FileDetail, type Say } from '@/lib/files';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { FileLinks } from './FileLinks';
import { MoveTo } from './MoveTo';
import { Popup } from './Popup';
import { Preview } from './Preview';

/** One file: look, download, older versions, links for outside, name, place, bin. */
export function FileWindow({ id, onClose, onChange, say }: { id: string; onClose: () => void; onChange: (gone?: string) => void; say: Say }) {
  const { data: f, error } = useApi<FileDetail>(`${FILES_API}/items/${id}`);
  const [tab, setTab] = useState<'file' | 'versions' | 'links'>('file'), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [moving, setMoving] = useState(false);
  if (!f) return error ? <Popup title={t('File')} onClose={onClose}><Message kind="error">{error.message}</Message></Popup> : null;
  const edit = atLeast(f.level, 'edit');
  const run = async (job: () => Promise<unknown>, close = '') => { setBusy(true); setErr(''); try { await job(); if (close) { say({ kind: 'notice', text: close }); onClose(); onChange(id); } else onChange(); } catch (e) { setErr(errorText(e)); } setBusy(false); };
  const rename = async () => { const name = await askText(t('New name'), f.name); if (name && name !== f.name) void run(() => files(`/items/${id}`, 'PATCH', { name })); };
  const remove = async () => { if (await askConfirm(t('Delete this file? It stays in the bin for {n} days.', { n: FILES.binDays }), t('Delete'))) void run(() => files(`/items/${id}`, 'DELETE'), t('The file is in the bin.')); };
  if (moving) return <MoveTo title={t('Move “{name}” to', { name: f.name })} onClose={() => setMoving(false)} onPick={(folderId) => { setMoving(false); void run(() => files(`/items/${id}/move`, 'POST', { folderId }), t('Moved.')); }} />;
  return (
    <Popup title={f.name} onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <Message kind="error">{err}</Message>
        {edit && <Tabs value={tab} onChange={setTab} items={[['file', t('File')], ['versions', t('Versions')], ['links', t('Links for outside')]]} />}
        {tab === 'file' && (
          <>
            <p className="m-0 text-sm text-muted-foreground">{bytesText(f.bytes)} · {t('Version {n}', { n: f.version })} · {f.versions[0]?.by}, {f.versions[0] && istWhen(f.versions[0].createdAt)}</p>
            <Preview key={f.version} id={id} name={f.name} bytes={f.bytes} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void run(() => downloadShared(id, f.name))}>{t('Download')}</Button>
              {edit && <><Button variant="outline" disabled={busy} onClick={() => void rename()}>{t('Rename')}</Button><Button variant="outline" disabled={busy} onClick={() => setMoving(true)}>{t('Move to another folder')}</Button><Button variant="danger" disabled={busy} onClick={() => void remove()}>{t('Delete')}</Button></>}
            </div>
          </>
        )}
        {tab === 'versions' && (
          <>
            <p className="m-0 text-sm text-muted-foreground">{t('Add a file with the same name to the folder to save a new version. The last {n} versions are kept.', { n: FILES.versions })}</p>
            <DataTable rows={f.versions} rowKey={(v) => String(v.number)} columns={[
              { key: 'n', label: t('Version'), render: (v) => <>{v.number}{v.number === f.version && ` · ${t('now')}`}</> },
              { key: 'by', label: t('Saved'), render: (v) => <>{v.by}<br /><span className="text-xs text-muted-foreground">{istWhen(v.createdAt)} · {bytesText(v.bytes)}</span></> },
              { key: 'do', label: <span className="sr-only">{t('Actions')}</span>, align: 'right', render: (v) => <span className="flex flex-wrap justify-end gap-1"><Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => downloadShared(id, f.name, v.number))}>{t('Download')}</Button>{v.number !== f.version && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => files(`/items/${id}/restore`, 'POST', { version: v.number }))}>{t('Use this one again')}</Button>}</span> },
            ]} />
          </>
        )}
        {tab === 'links' && <FileLinks id={id} name={f.name} onChange={() => onChange()} />}
      </div>
    </Popup>
  );
}
