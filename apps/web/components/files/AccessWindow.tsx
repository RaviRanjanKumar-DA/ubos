'use client';

import { useState } from 'react';
import { FOLDER_LEVELS, type FolderLevel, type FolderShare } from '@ubos/shared';
import { Button, Empty, Field, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { files, FILES_API, type Access, type Named, type Say } from '@/lib/files';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { Popup } from './Popup';

const KINDS: [FolderShare['kind'], string][] = [['user', 'One person'], ['team', 'A team'], ['role', 'A role']];

/** Who may open a top folder. Everything inside follows it. */
export function AccessWindow({ id, name, onClose, say }: { id: string; name: string; onClose: () => void; say: Say }) {
  const { data, error, isFetching } = useApi<Access>(`${FILES_API}/folders/${id}/access`);
  return <Popup title={t('Who may open “{name}”', { name })} onClose={onClose} wide>{error && <Message kind="error">{error.message}</Message>}{data && !isFetching && <AccessForm id={id} a={data} onClose={onClose} say={say} />}</Popup>;
}

function AccessForm({ id, a, onClose, say }: { id: string; a: Access; onClose: () => void; say: Say }) {
  const [everyone, setEveryone] = useState<string>(a.everyone ?? ''), [shares, setShares] = useState(a.shares), [kind, setKind] = useState<FolderShare['kind']>('user'), [ref, setRef] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const all: Record<FolderShare['kind'], Named[]> = { user: a.users, team: a.teams, role: a.roles }, levels = Object.entries(FOLDER_LEVELS).map(([k, l]) => [k, t(l)] as [string, string]);
  const left = all[kind].filter((x) => !shares.some((s) => s.kind === kind && s.refId === x.id));
  const save = async () => {
    setBusy(true); setErr('');
    try { await files(`/folders/${id}/access`, 'PUT', { everyone: everyone || null, shares }); say({ kind: 'notice', text: t('Saved.') }); onClose(); } catch (e) { setErr(errorText(e)); }
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-4">
      <Message kind="error">{err}</Message>
      <p className="m-0 text-sm text-muted-foreground">{t('Owner: {name}. The owner can always do everything. The rights count for all folders inside too.', { name: a.owner })}</p>
      <Field label={t('Everyone in the company')}><Select value={everyone} onChange={(e) => setEveryone(e.target.value)} options={[['', t('Cannot open it')], ['view', t(FOLDER_LEVELS.view)], ['edit', t(FOLDER_LEVELS.edit)]]} /></Field>
      {!shares.length && <Empty>{t('Nobody has been added yet.')}</Empty>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shares.map((s) => {
          const who = all[s.kind].find((x) => x.id === s.refId)?.name ?? t('Somebody who has left');
          return (
            <li key={s.kind + s.refId} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-32 flex-1 break-words"><b>{who}</b>{s.kind !== 'user' && <span className="text-muted-foreground"> · {t(s.kind === 'team' ? 'Team' : 'Role')}</span>}</span>
              <span className="w-48"><Select aria-label={t('Right of {name}', { name: who })} value={s.level} onChange={(e) => setShares(shares.map((x) => (x === s ? { ...s, level: e.target.value as FolderLevel } : x)))} options={levels} /></span>
              <Button size="sm" variant="ghost" onClick={() => setShares(shares.filter((x) => x !== s))}>{t('Remove')}</Button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <span className="w-32"><Select aria-label={t('Add')} value={kind} onChange={(e) => { setKind(e.target.value as FolderShare['kind']); setRef(''); }} options={KINDS.map(([k, l]) => [k, t(l)])} /></span>
        <span className="w-56"><Select aria-label={t('Who')} value={ref} onChange={(e) => setRef(e.target.value)} options={[['', t('Choose…')], ...left.map((x) => [x.id, x.name] as [string, string])]} /></span>
        <Button variant="outline" disabled={!ref} onClick={() => { setShares([...shares, { kind, refId: ref, level: 'view' }]); setRef(''); }}>{t('Add')}</Button>
      </div>
      <div><Button disabled={busy} onClick={() => void save()}>{t('Save')}</Button></div>
    </div>
  );
}
