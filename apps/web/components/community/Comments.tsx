'use client';

import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@ubos/ui/Dialogs';
import { COMMUNITY } from '@ubos/shared';
import { LessonText } from '@/components/portal/PortalCourses';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { HiddenBadge, Name, when } from './Person';
import { askReport } from './report';
import { failText, onComment, onPost, type CommentRow, type Place } from './types';

/** The talk under a post. */
export function Comments({ place, postId, onCount }: { place: Place; postId: string; onCount: () => void }) {
  const [rows, setRows] = useState<CommentRow[] | null>(null), [text, setText] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const { org } = place, path = onPost(place, postId, '/comments');
  const load = useCallback(() => portalApi<CommentRow[]>(org, path).then(setRows).catch((e) => { setRows([]); setMsg(failText(e)); }), [org, path]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setMsg(''); try { await fn(); await load(); onCount(); } catch (e) { setMsg(failText(e)); } setBusy(false); };
  const send = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await portalApi(org, path, { method: 'POST', body: { text } }); setText(''); }); };
  const remove = async (c: CommentRow) => { if (await askConfirm(t('Remove this comment for good?'), t('Remove'))) run(() => portalApi(org, onComment(place, c.id), { method: 'DELETE' })); };
  const hide = (c: CommentRow) => run(() => portalApi(org, onComment(place, c.id), { method: 'PATCH', body: { hidden: !c.hidden } }));
  const report = async (c: CommentRow) => { const m = await askReport(place, postId, c.id); if (m) setMsg(m); };
  return (
    <div className="mt-3 border-0 border-t border-solid border-border pt-3">
      {!rows ? <p className="m-0 text-sm text-muted-foreground">{t('Loading…')}</p> : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((c) => (
            <li key={c.id} className="text-sm">
              <div className="flex flex-wrap items-center gap-x-2"><Name by={c.by} team={place.teamName} /><span className="text-xs text-muted-foreground">{when(c.at)}</span><HiddenBadge why={c.hidden} /></div>
              <LessonText text={c.text} />
              <div className="flex flex-wrap gap-3 text-xs">
                {place.team && !c.by.mine && <button type="button" className="link-btn" disabled={busy} onClick={() => hide(c)}>{c.hidden ? t('Show again') : t('Hide')}</button>}
                {(place.team || c.by.mine) && <button type="button" className="link-btn" disabled={busy} onClick={() => remove(c)}>{t('Remove')}</button>}
                {!place.team && !c.by.mine && !c.by.team && <button type="button" className="link-btn" onClick={() => report(c)}>{t('Report it')}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="m-0 mt-2 text-sm" role="status">{msg}</p>}
      <form onSubmit={send} className="mt-3 flex gap-2">
        <input className="input min-w-0 flex-1" aria-label={t('Your comment')} placeholder={t('Write a comment')} maxLength={COMMUNITY.commentMax} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn sm" disabled={busy || !text.trim()}>{t('Send')}</button>
      </form>
    </div>
  );
}
