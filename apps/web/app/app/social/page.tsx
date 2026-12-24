'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { calendarDays } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Accounts } from '@/components/social/Accounts';
import { MonthView } from '@/components/social/MonthView';
import { PostCard } from '@/components/social/PostCard';
import { PostEditor, toDraft, type Draft } from '@/components/social/PostEditor';
import { Button, Card, Message, PageHeader } from '@/components/ui';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { SOCIAL_API, type SocialData, type SocialPost } from '@/lib/social';
import { api } from '@/lib/api';

type Msg = { kind: 'notice' | 'error'; text: string };
const RESULT: Record<string, Msg> = {
  SOCIAL_OK: { kind: 'notice', text: 'Connected. You can plan posts for it now.' },
  NO_PAGES: { kind: 'error', text: 'No page was found. Allow at least one Facebook page while connecting.' },
  CANCELLED: { kind: 'error', text: 'Connecting was cancelled.' },
};

/** Post calendar for Instagram, Facebook and LinkedIn (8.26). */
export default function SocialPage() {
  const { version, me } = useShell(), here = !!me?.currentWorkspaceId;
  const [month, setMonth] = useState(() => istDay(new Date()).slice(0, 7));
  const [draft, setDraft] = useState<Draft | null>(null), [open, setOpen] = useState<SocialPost | null>(null), [msg, setMsg] = useState<Msg | null>(null);
  const days = calendarDays(month), top = useRef<HTMLDivElement>(null);
  const list = useApi<SocialData>(here ? `${SOCIAL_API}?from=${days[0]}&to=${days[days.length - 1]}` : null, { deps: [version] }), d = list.data;
  const names = useMemo(() => new Map(d?.accounts.map((a) => [a.id, a.name])), [d]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search), result = q.get('result'), post = q.get('post');
    if (!result && !post) return;
    window.history.replaceState(null, '', '/app/social');
    if (result) { const m = RESULT[result] ?? { kind: 'error' as const, text: 'Connecting did not work. Please try again.' }; setMsg({ ...m, text: t(m.text) }); }
    if (post) api<SocialPost>(`${SOCIAL_API}/posts/${encodeURIComponent(post)}`).then(setOpen).catch(() => {});
  }, []);
  // Posts leave the server once a minute, so a page that waits for one looks again by itself.
  const moving = !!d?.posts.some((p) => p.targets.some((x) => x.state === 'sending' || (x.state === 'waiting' && new Date(p.publishAt!).getTime() < Date.now()))), refetch = list.refetch;
  useEffect(() => { if (!moving) return; const h = setInterval(() => void refetch(), 10_000); return () => clearInterval(h); }, [moving, refetch]);

  const show = useCallback(() => setTimeout(() => top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50), []);
  const edit = (x: Draft) => { setDraft(x); setOpen(null); setMsg(null); show(); };
  const fresh = (day?: string) => edit({ id: null, text: '', link: '', photoIds: [], at: day ? `${day}T10:00` : '', targets: d?.accounts.filter((a) => a.status === 'active').map((a) => `${a.network}:${a.id}`) ?? [] });
  const done = (m: Msg) => { setMsg(m); setOpen(null); void list.refetch(); };
  const card = (p: SocialPost) => <PostCard key={p.id} p={p} names={names} onEdit={() => edit(toDraft(p, false))} onCopy={() => edit(toDraft(p, true))} onDone={done} />;

  if (!here) return <><PageHeader title={t('Social media posts')} note={t('Plan posts for Instagram, Facebook and LinkedIn in one calendar.')} /><PickWorkspace text={t('Posts belong to one business line.')} /></>;
  return (
    <>
      <PageHeader title={t('Social media posts')} note={t('Plan posts for Instagram, Facebook and LinkedIn in one calendar.')} />
      <Message kind="error">{list.error?.message}</Message>
      <div ref={top} className="scroll-mt-20" />
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {d && (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
          {draft ? <PostEditor key={`${draft.id}${draft.at}${draft.text}`} d={d} draft={draft} onClose={() => setDraft(null)} onSaved={(text) => { setDraft(null); done({ kind: 'notice', text }); }} /> : <div><Button onClick={() => fresh()}>{t('New post')}</Button></div>}
          {open && <Card title={t('Post')} actions={<Button variant="ghost" onClick={() => setOpen(null)}>{t('Close')}</Button>}>{card(open)}</Card>}
          {!!d.attention.length && <Card title={t('Needs you')}><div className="flex flex-col gap-3">{d.attention.map(card)}</div></Card>}
          <Card title={t('Calendar')}><MonthView month={month} setMonth={setMonth} posts={d.posts} onOpen={(p) => { setOpen(p); setDraft(null); show(); }} onDay={fresh} /></Card>
          {!!d.drafts.length && <Card title={t('Drafts')}><div className="flex flex-col gap-3">{d.drafts.map(card)}</div></Card>}
          <Accounts d={d} onDone={done} />
        </div>
      )}
    </>
  );
}
