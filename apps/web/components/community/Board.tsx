'use client';

import { useEffect, useState } from 'react';
import { BOARD_PERIODS, COMMUNITY_POINTS, type BoardPeriod } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { failText, inside, type BoardData, type Place } from './types';

/** Who has the most points this week, this month or ever, and what brings them. */
export function Board({ place }: { place: Place }) {
  const [period, setPeriod] = useState<BoardPeriod>('week'), [d, setD] = useState<BoardData | null>(null), [err, setErr] = useState('');
  const { org } = place, path = inside(place, `/board?period=${period}`), P = COMMUNITY_POINTS;
  useEffect(() => { portalApi<BoardData>(org, path).then(setD).catch((e) => setErr(failText(e))); }, [org, path]);
  const earn: [string, number][] = [[t('Pass a test'), P.test.points], [t('Finish a lesson'), P.lesson.points], [t('Check in to a challenge'), P.checkin.points], [t('Finish a challenge'), P.challenge.points], [t('Write a post'), P.post.points], [t('Write a comment'), P.comment.points], [t('Get a like'), P.like.points]];
  return (
    <>
      {err && <div className="error" role="alert">{err}</div>}
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('Period')}>{(Object.keys(BOARD_PERIODS) as BoardPeriod[]).map((p) => <button key={p} type="button" aria-pressed={p === period} className={`btn sm ${p === period ? '' : 'outline'}`} onClick={() => setPeriod(p)}>{t(BOARD_PERIODS[p])}</button>)}</div>
      {!d ? <p className="text-muted-foreground">{t('Loading…')}</p> : !d.rows.length ? <p className="py-4 text-muted-foreground">{t('No points yet in this time.')}</p> : (
        <ol className="m-0 list-none p-0">
          {d.rows.map((r, i) => <li key={i} className={`flex items-center gap-3 rounded-md px-3 py-2 ${r.mine ? 'bg-brand-50' : ''}`}><b className="w-7 text-right tabular-nums">{r.place}</b><span className="min-w-0 flex-1 break-words">{r.name}{r.mine && <> <span className="badge grey">{t('You')}</span></>}</span>{r.streak > 1 && <span className="text-xs text-muted-foreground">{t('{n} days in a row', { n: r.streak })}</span>}<b className="tabular-nums">{r.points}</b></li>)}
        </ol>
      )}
      {d?.me && !d.rows.some((r) => r.mine) && <p className="mt-2 text-sm">{d.me.place ? t('You are number {n} with {p} points.', { n: d.me.place, p: d.me.points }) : t('You have no points yet in this time.')}</p>}
      <details className="mt-4 text-sm"><summary className="cursor-pointer">{t('How do points come?')}</summary><ul className="m-0 mt-2 pl-5 leading-relaxed">{earn.map(([l, n]) => <li key={l}>{l}: {n}</li>)}</ul><p className="mt-2 text-muted-foreground">{t('Each has a limit a day. When a post is removed, its points go too.')}</p></details>
    </>
  );
}
