'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, use, useState } from 'react';
import { Board } from '@/components/community/Board';
import { ChallengeCard } from '@/components/community/ChallengeCard';
import { ChallengeForm } from '@/components/community/ChallengeForm';
import { CommunityForm } from '@/components/community/CommunityForm';
import { Feed } from '@/components/community/Feed';
import { Members, Reported } from '@/components/community/TeamLists';
import { failText, type ChallengeRow, type Place, type TeamCommunity } from '@/components/community/types';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Message, PageHeader, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { TEAM } from '@/lib/portal';
import { useApi, useQueryClient } from '@/lib/query';

type Tab = 'posts' | 'challenges' | 'board' | 'members' | 'reports' | 'settings';

/** One community, for the people who look after it. */
function CommunityRoom({ id }: { id: string }) {
  const path = `/api/v1/community/${id}`, qc = useQueryClient(), asked = useSearchParams().get('tab');
  const [tab, setTab] = useState<Tab>(asked === 'reports' ? 'reports' : 'posts'), [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null), [adding, setAdding] = useState(false);
  const { data: c, error } = useApi<TeamCommunity>(path);
  const back = <Link href="/app/community">{t('All communities')}</Link>;
  if (!c) return <><PageHeader title={t('Community')} note={back} /><Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message></>;
  const again = () => qc.invalidateQueries({ predicate: (q) => JSON.stringify(q.queryKey).includes('/api/v1/community') });
  const run = async (fn: () => Promise<unknown>, done?: string) => { setMsg(null); try { await fn(); if (done) setMsg({ kind: 'notice', text: done }); } catch (e) { setMsg({ kind: 'error', text: failText(e) }); } await again(); };
  const patch = (body: object, done: string) => run(() => api(path, { method: 'PATCH', body }), done);
  const open = async () => { if (await askConfirm(c.isOpen ? t('Close the community? Members no longer see it. Everything is kept.') : t('Open the community? Members see it in their portal at once.'), c.isOpen ? t('Close it') : t('Open the community'))) await patch({ isOpen: !c.isOpen }, c.isOpen ? t('The community is closed.') : t('The community is open.')); };
  const end = async (h: ChallengeRow) => { if (await askConfirm(t('End “{name}” now? Nobody can check in any more.', { name: h.title }), t('End it'))) await run(() => api(`/api/v1/community/challenges/${h.id}`, { method: 'PATCH', body: { closed: true } })); };
  const place: Place = { org: TEAM, id, team: true, teamName: c.team };
  return (
    <>
      <PageHeader title={c.name} note={back} actions={<>{c.isOpen ? <Badge tone="ok">{t('Open for members')}</Badge> : <Badge tone="warn">{t('Not open yet')}</Badge>}<Button variant={c.isOpen ? 'outline' : 'primary'} onClick={open}>{c.isOpen ? t('Close it') : t('Open the community')}</Button></>} />
      <Tabs<Tab> value={tab} onChange={(v) => { setTab(v); setMsg(null); }} items={[['posts', t('Posts')], ['challenges', t('Challenges')], ['board', t('Points earned')], ['members', t('Members: {n}', { n: c.members })], ['reports', c.reports ? t('Reported: {n}', { n: c.reports }) : t('Reported')], ['settings', t('Settings')]]} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {tab === 'posts' && <Card><Feed place={place} write canMail={c.isOpen} onChange={again} /></Card>}
      {tab === 'challenges' && <Card title={t('Challenges')} actions={<Button size="sm" onClick={() => setAdding(true)}>{t('New challenge')}</Button>}>{!c.challenges.length && <p className="m-0 text-muted-foreground">{t('A challenge gives members something small to do every day, with a check-in.')}</p>}{c.challenges.map((h) => <ChallengeCard key={h.id} c={h}>{h.state !== 'over' && <Button size="sm" variant="ghost" onClick={() => end(h)}>{t('End it')}</Button>}</ChallengeCard>)}</Card>}
      {tab === 'board' && <Card><Board place={place} /></Card>}
      {tab === 'members' && <Members path={path} run={run} />}
      {tab === 'reports' && <Reported path={path} run={run} />}
      {tab === 'settings' && <Card><CommunityForm start={{ name: c.name, about: c.about, forAll: c.forAll, packageIds: c.packageIds, membersPost: c.membersPost }} products={c.products} button={t('Save')} save={async (s) => { await api(path, { method: 'PATCH', body: s }); setMsg({ kind: 'notice', text: t('Saved.') }); await again(); }} /></Card>}
      {adding && <ChallengeForm id={id} onClose={() => setAdding(false)} onDone={() => { setAdding(false); again(); }} />}
    </>
  );
}
export default function CommunityRoomPage({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Suspense><CommunityRoom id={id} /></Suspense>; }
