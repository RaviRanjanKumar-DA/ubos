'use client';

import { useCallback, useEffect, useState } from 'react';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { Composer } from './Composer';
import { PostCard } from './PostCard';
import { failText, inside, type Place, type PostRow } from './types';

interface Page { posts: PostRow[]; more: boolean }
/** Posts, newest first, a page at a time. `challenge` shows only its check-ins. */
export function Feed({ place, write, canMail, challenge, onChange }: { place: Place; write: boolean; canMail?: boolean; challenge?: string; onChange?: () => void }) {
  const [d, setD] = useState<Page | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const { org, id } = place;
  const get = useCallback((before?: string) => portalApi<Page>(org, `/community/${id}/posts?${new URLSearchParams({ ...(before ? { before } : {}), ...(challenge ? { challenge } : {}) })}`), [org, id, challenge]);
  const load = useCallback(() => get().then(setD).catch((e) => { setD({ posts: [], more: false }); setErr(failText(e)); }), [get]);
  useEffect(() => { load(); }, [load]);
  const older = async () => { setBusy(true); try { const last = d!.posts.filter((p) => !p.pinned || challenge).at(-1), n = await get(last?.id); setD({ posts: [...d!.posts, ...n.posts.filter((p) => !d!.posts.some((x) => x.id === p.id))], more: n.more }); } catch (e) { setErr(failText(e)); } setBusy(false); };
  const change = (pid: string) => (v: Partial<PostRow> | null) => { setD((x) => x && { ...x, posts: v ? x.posts.map((p) => (p.id === pid ? { ...p, ...v } : p)) : x.posts.filter((p) => p.id !== pid) }); if (!v || 'comments' in v) onChange?.(); };
  return (
    <>
      {err && <div className="error" role="alert">{err}</div>}
      {write && <Composer key={inside(place)} place={place} canMail={canMail} onDone={() => { load(); onChange?.(); }} />}
      {!d ? <p className="text-muted-foreground">{t('Loading…')}</p> : !d.posts.length ? <p className="py-6 text-center text-muted-foreground">{t('No posts yet. Write the first one.')}</p> : d.posts.map((p) => <PostCard key={p.id} place={place} p={p} change={change(p.id)} reload={load} />)}
      {d?.more && <div className="mt-3 text-center"><button className="btn sm outline" disabled={busy} onClick={older}>{busy ? t('Loading…') : t('Older posts')}</button></div>}
    </>
  );
}
