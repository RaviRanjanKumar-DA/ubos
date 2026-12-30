'use client';

import { useCallback, useEffect, useState } from 'react';
import { COMMUNITY } from '@ubos/shared';
import { Board } from '@/components/community/Board';
import { ChallengeCard } from '@/components/community/ChallengeCard';
import { Composer } from '@/components/community/Composer';
import { Feed } from '@/components/community/Feed';
import { failText, inside, type ChallengeRow, type MeRow, type Place } from '@/components/community/types';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';

export interface CommunityRow { id: string; name: string; about: string }
interface Home extends CommunityRow { membersPost: boolean; team: string; me: MeRow; challenges: ChallengeRow[] }
type Part = 'posts' | 'challenges' | 'board' | 'me';

/** Customer portal: the communities of this customer. */
export function PortalCommunity({ org, rooms }: { org: string; rooms: CommunityRow[] }) {
  const [id, setId] = useState(rooms[0].id);
  return (
    <>
      {rooms.length > 1 && <label className="mb-3 block text-sm">{t('Community')}<select className="input mt-1" value={id} onChange={(e) => setId(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
      <Room key={id} org={org} id={id} />
    </>
  );
}

function Room({ org, id }: { org: string; id: string }) {
  const [h, setH] = useState<Home | null>(null), [err, setErr] = useState(''), [part, setPart] = useState<Part>('posts'), [doing, setDoing] = useState<string | null>(null);
  const load = useCallback(() => portalApi<Home>(org, `/community/${id}`).then(setH).catch((e) => setErr(failText(e))), [org, id]);
  useEffect(() => { load(); }, [load]);
  if (!h) return err ? <div className="error" role="alert">{err}</div> : <p className="muted">{t('Loading…')}</p>;
  const place: Place = { org, id, team: false, teamName: h.team }, m = h.me, today = h.challenges.filter((c) => c.state === 'running' && !c.mine?.today && !c.mine?.finished);
  const parts: [Part, string][] = [['posts', t('Posts')], ...(h.challenges.length ? [['challenges', t('Challenges')] as [Part, string]] : []), ['board', t('Points earned')], ['me', t('About me')]];
  return (
    <>
      <h3 className="portal-h2">{h.name}</h3>
      {h.about && <p className="m-0 mb-3 text-sm whitespace-pre-wrap">{h.about}</p>}
      <div className="mb-4 flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-secondary px-4 py-3 text-sm">
        <span><b className="text-lg">{m.streak}</b> {t('days in a row')}</span><span><b className="text-lg">{m.points}</b> {t('points')}</span>
        <span className="basis-full text-muted-foreground">{m.todayDone ? t('Today counts. Come back tomorrow to keep going.') : m.streak ? t('Learn, check in or write something today to keep your days in a row.') : t('Learn, check in or write something to begin.')}</span>
      </div>
      <div className="mb-3 flex flex-wrap gap-2" role="tablist">{parts.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={part === k} className={`btn sm ${part === k ? '' : 'outline'}`} onClick={() => setPart(k)}>{l}</button>)}</div>
      {part === 'posts' && !!today.length && <p className="mb-3 text-sm">{t('Today’s check-in is open: {name}', { name: today.map((c) => c.title).join(', ') })} <button type="button" className="link-btn" onClick={() => setPart('challenges')}>{t('Go there')}</button></p>}
      {part === 'posts' && <Feed place={place} write={h.membersPost} onChange={load} />}
      {part === 'challenges' && h.challenges.map((c) => (
        <div key={c.id}>
          <ChallengeCard c={c}>{c.state === 'running' && (c.mine!.today ? <span className="badge ok">{t('Checked in today')}</span> : doing !== c.id && <button type="button" className="btn sm" onClick={() => setDoing(c.id)}>{t('Check in for today')}</button>)}</ChallengeCard>
          {doing === c.id && <Composer place={place} challenge={c} onDone={() => { setDoing(null); load(); }} onCancel={() => setDoing(null)} />}
        </div>
      ))}
      {part === 'board' && <Board place={place} />}
      {part === 'me' && <AboutMe place={place} me={m} saved={load} />}
    </>
  );
}

function AboutMe({ place, me, saved }: { place: Place; me: MeRow; saved: () => Promise<void> }) {
  const [name, setName] = useState(me.name), [mails, setMails] = useState(me.mails), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await portalApi(place.org, inside(place, '/me'), { method: 'PATCH', body: { name, mails } }); await saved(); setMsg({ ok: true, text: t('Saved.') }); } catch (x) { setMsg({ ok: false, text: failText(x) }); } };
  return (
    <form onSubmit={save} className="flex max-w-md flex-col gap-3">
      {msg && <div className={msg.ok ? 'notice' : 'error'} role="status">{msg.text}</div>}
      <label className="text-sm">{t('Name others see')}<input className="input mt-1" required minLength={2} maxLength={COMMUNITY.nameMax} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <p className="m-0 text-sm text-muted-foreground">{t('Other members never see your phone number, email or full name. The team knows who you are.')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mails} onChange={(e) => setMails(e.target.checked)} />{t('Send me news of the team by email')}</label>
      <p className="m-0 text-sm">{t('Your longest time in a row: {n} days', { n: me.best })}</p>
      <div><button className="btn">{t('Save')}</button></div>
    </form>
  );
}
