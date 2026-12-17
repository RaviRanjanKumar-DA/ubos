'use client';

import { useState, type ReactNode } from 'react';
import { cleanLineName, LINE_NAME_MAX, LINE_NAME_MIN, lineRoomText } from '@ubos/shared';
import { askConfirm, askText, type Translate } from './Dialogs';
import { Badge, Message } from './kit';

export interface EditableLine { id: string; name: string; template?: string | null; isArchived: boolean; leadCount?: number }
export interface LineRoomInfo { used: number; max: number | null; full: boolean }

const english: Translate = (text) => text;
const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Failed');

/**
 * Add, rename, archive and restore an organization's business lines (workspaces). Used on the customer's
 * Business lines page and in the Platform Console's organization profile; the caller does the API calls.
 */
export function BusinessLinesEditor({ lines, room, canEdit, onAdd, onRename, onArchive, extra, t = english }: {
  lines: EditableLine[];
  room: LineRoomInfo | null;
  canEdit: boolean;
  onAdd: (name: string) => Promise<unknown>;
  onRename: (id: string, name: string) => Promise<unknown>;
  onArchive: (id: string, archived: boolean) => Promise<unknown>;
  /** More buttons on a line, e.g. a Settings link. */
  extra?: (line: EditableLine) => ReactNode;
  t?: Translate;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const active = lines.filter((l) => !l.isArchived).length;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ kind: 'notice', text: ok }); return true; } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); return false; } finally { setBusy(false); }
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = cleanLineName(name);
    if (n.length < LINE_NAME_MIN) return setMsg({ kind: 'error', text: t('Enter at least 2 characters') });
    if (await run(() => onAdd(n), `${t('Added')} “${n}”.`)) setName('');
  };
  const rename = async (l: EditableLine) => {
    const n = cleanLineName((await askText(t('New name for this business line'), l.name)) ?? '');
    if (!n || n === l.name) return;
    if (n.length < LINE_NAME_MIN || n.length > LINE_NAME_MAX) return setMsg({ kind: 'error', text: t('Use 2 to 60 characters') });
    await run(() => onRename(l.id, n), `${t('Renamed to')} “${n}”.`);
  };
  const archive = async (l: EditableLine) => {
    if (!l.isArchived && !(await askConfirm(`${t('Archive')} ${l.name}? ${t('It disappears from the business line switcher; its leads and data are kept and you can restore it later.')}`))) return;
    await run(() => onArchive(l.id, !l.isArchived), l.isArchived ? `${l.name} ${t('restored.')}` : `${l.name} ${t('archived.')}`);
  };

  return (
    <div>
      {room && <div className="small muted mb-2">{lineRoomText(room.max, room.used)}</div>}
      <ul className="m-0 list-none p-0">
        {lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2" style={l.isArchived ? { opacity: 0.6 } : undefined}>
            <span className="flex flex-wrap items-center gap-2">
              <b>{l.name}</b>
              {l.isArchived && <Badge tone="grey">{t('Archived')}</Badge>}
              {l.leadCount !== undefined && <Badge tone="grey">{l.leadCount} {l.leadCount === 1 ? t('lead') : t('leads')}</Badge>}
            </span>
            <span className="flex flex-wrap items-center gap-1">
              {extra?.(l)}
              {canEdit && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => rename(l)}>{t('Rename')}</button>}
              {canEdit && (l.isArchived || active > 1) && (
                <button type="button" className="btn sm ghost" disabled={busy || (l.isArchived && !!room?.full)} title={l.isArchived && room?.full ? t('The plan limit is used. Archive another business line or upgrade first.') : undefined} onClick={() => archive(l)}>
                  {l.isArchived ? t('Restore') : t('Archive')}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form onSubmit={add} className="mt-3 flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="bl-new">{t('New business line name')}</label>
          <input id="bl-new" className="input" style={{ maxWidth: 360 }} maxLength={LINE_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)}
            placeholder={t('New business line, e.g. Course or Software')} disabled={busy || !!room?.full} />
          <button className="btn sm" disabled={busy || !!room?.full || cleanLineName(name).length < LINE_NAME_MIN}>{t('Add business line')}</button>
          {room?.full && <span className="small muted">{t('The plan limit is used. Archive one or upgrade the plan to add more.')}</span>}
        </form>
      )}
      <Message kind={msg?.kind}>{msg?.text}</Message>
    </div>
  );
}
