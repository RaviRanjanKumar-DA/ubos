'use client';

import { useState } from 'react';
import { askConfirm } from '@ubos/ui/Dialogs';
import { LessonText } from '@/components/portal/PortalCourses';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { Comments } from './Comments';
import { HiddenBadge, Name, when } from './Person';
import { Photo } from './Photo';
import { askReport } from './report';
import { failText, onPost, type Place, type PostRow } from './types';

/** One post with its photo, likes and comments, and what this person may do with it. */
export function PostCard({ place, p, change, reload }: { place: Place; p: PostRow; change: (v: Partial<PostRow> | null) => void; reload: () => void }) {
  const [talk, setTalk] = useState(false), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setMsg(''); try { await fn(); } catch (e) { setMsg(failText(e)); } setBusy(false); };
  const like = () => run(async () => change(await portalApi<{ likes: number; liked: boolean }>(place.org, onPost(place, p.id, '/like'), { method: p.liked ? 'DELETE' : 'POST' })));
  const patch = (body: { pinned?: boolean; hidden?: boolean }) => run(async () => { await portalApi(place.org, onPost(place, p.id), { method: 'PATCH', body }); reload(); });
  const remove = async () => { if (await askConfirm(t('Remove this post for good? Its photo and comments go too.'), t('Remove'))) run(async () => { await portalApi(place.org, onPost(place, p.id), { method: 'DELETE' }); change(null); }); };
  const report = async () => { const m = await askReport(place, p.id); if (m) setMsg(m); };
  return (
    <article className="border-0 border-b border-solid border-border py-4 last:border-b-0">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <Name by={p.by} team={place.teamName} /><span className="text-xs text-muted-foreground">{when(p.at)}</span>
        {p.pinned && <span className="badge grey">{t('Pinned')}</span>}{p.challenge && <span className="badge grey">{p.challenge.title}</span>}<HiddenBadge why={p.hidden} />
        {p.mail && <span className="badge grey">{p.mail === 'sent' ? t('Sent by email') : t('Emails are going out')}</span>}
      </div>
      {p.text && <LessonText text={p.text} />}
      {p.photoId && <Photo place={place} id={p.photoId} />}
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        {place.team || p.by.mine ? <span className="text-muted-foreground">{t('Likes: {n}', { n: p.likes })}</span> : <button type="button" className={`btn sm ${p.liked ? '' : 'outline'}`} aria-pressed={p.liked} disabled={busy} onClick={like}>{t('Like')} {p.likes || ''}</button>}
        <button type="button" className="link-btn" aria-expanded={talk} onClick={() => setTalk(!talk)}>{t('Comments: {n}', { n: p.comments })}</button>
        {place.team && !p.hidden && <button type="button" className="link-btn" disabled={busy} onClick={() => patch({ pinned: !p.pinned })}>{p.pinned ? t('Unpin') : t('Pin on top')}</button>}
        {place.team && !p.by.mine && <button type="button" className="link-btn" disabled={busy} onClick={() => patch({ hidden: !p.hidden })}>{p.hidden ? t('Show again') : t('Hide')}</button>}
        {(place.team || p.by.mine) && <button type="button" className="link-btn" disabled={busy} onClick={remove}>{t('Remove')}</button>}
        {!place.team && !p.by.mine && !p.by.team && <button type="button" className="link-btn" onClick={report}>{t('Report it')}</button>}
      </div>
      {msg && <p className="m-0 mt-2 text-sm" role="status">{msg}</p>}
      {talk && <Comments place={place} postId={p.id} onCount={() => portalApi<unknown[]>(place.org, onPost(place, p.id, '/comments')).then((r) => change({ comments: r.length })).catch(() => undefined)} />}
    </article>
  );
}
