'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SafeVideo } from '@/components/video/SafeVideo';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';

interface Video { id: string; title: string; description: string | null; source: string; durationSec: number | null; percent: number; completed: boolean }
interface Course { packageId: string; name: string; accessUntil: string | null; videos: Video[]; done: number }
export interface Play { kind: 'file' | 'iframe' | 'link'; src: string; mark: string | null; title: string; description: string | null; percent: number; completed: boolean }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const mins = (s: number | null) => (s ? `${Math.floor(s / 60)} min` : '');

/** Customer portal: class videos of the courses this customer can watch now, with their progress. */
export function PortalVideos({ org }: { org: string }) {
  const [rows, setRows] = useState<Course[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<(Play & { id: string }) | null>(null);
  const load = useCallback(() => portalApi<Course[]>(org, '/videos').then(setRows).catch((e) => { setRows([]); setErr(e.message); }), [org]);
  useEffect(() => { load(); }, [load]);
  const play = async (v: Video) => {
    setErr('');
    try {
      const p = await openVideo(org, v.id);
      if (p.kind === 'link') window.open(p.src, '_blank', 'noopener');
      setOpen({ ...p, id: v.id });
    } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); }
  };
  if (!rows) return <div className="portal-empty">Loading…</div>;
  return (
    <>
      {err && <div className="error">{err}</div>}
      {!rows.length ? <div className="portal-empty">No class videos for your courses yet.</div> : rows.map((c) => (
        <div key={c.packageId} style={{ marginBottom: 18 }}>
          <h3 className="portal-h2">{c.name} <span className="small muted">· {c.done} of {c.videos.length} watched{c.accessUntil ? ` · until ${day(c.accessUntil)}` : ''}</span></h3>
          <ul className="portal-list">
            {c.videos.map((v, i) => (
              <li key={v.id}>
                <div className="portal-li-main"><b>{i + 1}. {v.title}</b><span className="small muted">{[mins(v.durationSec), v.completed ? 'Watched' : v.percent ? `${v.percent}% watched` : 'Not started'].filter(Boolean).join(' · ')}</span>
                  <span className="ev-bar-mini" aria-hidden="true"><span style={{ width: `${v.completed ? 100 : v.percent}%` }} /></span></div>
                <div className="portal-li-act"><button className="btn sm" onClick={() => play(v)}>{v.percent && !v.completed ? 'Continue' : 'Watch'}</button></div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {open && <Player org={org} p={open} onClose={() => { setOpen(null); load(); }} />}
    </>
  );
}

/** Opens a video for this browser. */
export const openVideo = (org: string, id: string) => portalApi<Play>(org, `/videos/${id}/play`, { method: 'POST', cookies: true });

/** Our player for uploads reports progress every 30 s; embedded and linked videos get "I have watched this". */
export function Player({ org, p, onClose, children }: { org: string; p: Play & { id: string }; onClose: () => void; children?: React.ReactNode }) {
  const since = useRef(0);
  const pos = useRef({ at: 0, of: 0 });
  const [done, setDone] = useState(p.completed);
  const [src, setSrc] = useState(p.src);
  const [stop, setStop] = useState('');
  const report = useCallback((final = false) => {
    if (p.kind !== 'file' || since.current < (final ? 1 : 30)) return;
    const watched = since.current; since.current = 0;
    portalApi<{ completed: boolean; taken: boolean }>(org, `/videos/${p.id}/progress`, { method: 'POST', cookies: true, body: { watchedSeconds: watched, position: pos.current.at, duration: pos.current.of } }).then((r) => { setDone(r.completed); if (r.taken) setStop(t('Your videos are now playing on another device')); }).catch(() => undefined);
  }, [org, p.id, p.kind]);
  useEffect(() => () => report(true), [report]);
  const last = useRef(0);
  // The player only knows that it failed; the address itself says why.
  const why = async () => {
    const r = await fetch(src, { credentials: 'include' }).catch(() => null);
    const b = r && !r.ok ? ((await r.json().catch(() => null)) as { code?: string; message?: string } | null) : null;
    const framed = b?.code === 'STREAM_DEVICE' && window.top !== window;
    setStop(framed ? t('Your browser does not play videos inside another website. Open this page in its own tab.') : b?.message && b.code !== 'STREAM_ONLY_PLAYER' ? b.message : t('The video stopped. Check your internet.'));
  };
  const again = async () => {
    try { setSrc((await openVideo(org, p.id)).src); setStop(''); } catch (e) { setStop(e instanceof Error ? e.message : 'Failed'); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>{p.title}</h2>
        {stop ? <div className="mb-2.5 flex aspect-video flex-col items-center justify-center gap-3 rounded-lg bg-black p-4 text-center text-sm text-white" role="alert"><span>{stop}</span><button className="btn sm" onClick={again}>{t('Play here')}</button></div> : p.kind !== 'link' && (
          <SafeVideo kind={p.kind} src={src} title={p.title} mark={p.mark} video={{
            onLoadedMetadata: (e) => { const v = e.currentTarget; if (pos.current.at) v.currentTime = pos.current.at; else if (p.percent && !p.completed && Number.isFinite(v.duration)) v.currentTime = (v.duration * p.percent) / 100; },
            onTimeUpdate: (e) => { const v = e.currentTarget, t = v.currentTime, d = t - last.current; if (d > 0 && d < 2) since.current += d; last.current = t; pos.current = { at: t, of: Number.isFinite(v.duration) ? v.duration : 0 }; report(); },
            onPause: () => report(true), onEnded: () => report(true), onError: why,
          }} />
        )}
        {p.kind === 'link' && <p className="muted">{t('The video opened in a new tab.')} <a href={p.src} target="_blank" rel="noopener">{t('Open it again')}</a></p>}
        {p.description && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{p.description}</p>}
        {children}
        <div className="row end">
          {p.kind !== 'file' && !done && <button className="btn outline" onClick={() => portalApi(org, `/videos/${p.id}/progress`, { method: 'POST', body: { watched: true } }).then(() => setDone(true)).catch(() => undefined)}>{t('I have watched this')}</button>}
          {done && <span className="badge ok">{t('Watched')}</span>}
          <button className="btn ghost" onClick={onClose}>{t('Close')}</button>
        </div>
      </div>
    </div>
  );
}
