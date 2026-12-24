'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { PickWorkspace } from '@/components/PickWorkspace';
import { api, apiChunk, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { Recordings } from '@/components/recordings/Recordings';
import { Tabs } from '@/components/ui';

interface Opt { value: string; label: string }
interface Options { courses: (Opt & { kind: string })[]; sources: Opt[]; maxBytes: number; events: Opt[] }
interface Video { id: string; packageId: string; title: string; description: string | null; source: string; url: string | null; uploadStatus: string; fileBytes: number; fileTotal: number; durationSec: number | null; position: number; viewers: number; completed: number; avgPercent: number }
interface Viewer { customer: { id: string; code: string; name: string; mobile: string | null } | null; opens: number; percent: number; secondsWatched: number; completedAt: string | null; lastAt: string }
const PIECE = 4 * 1024 * 1024;
const mins = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');

/** Class videos of each course: customers with active access watch them in the customer portal. */
export default function VideosPage() {
  const { me, version } = useShell();
  const [opts, setOpts] = useState<Options | null>(null);
  const [tab, setTab] = useState<'videos' | 'recordings'>('videos');
  useEffect(() => { if (new URLSearchParams(window.location.search).get('tab') === 'recordings') setTab('recordings'); }, []);
  const [course, setCourse] = useState('');
  const [rows, setRows] = useState<Video[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [viewers, setViewers] = useState<Video | null>(null);
  const [playing, setPlaying] = useState<{ title: string; kind: string; src: string } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => api<Video[]>(`/api/v1/videos${course ? `?packageId=${course}` : ''}`).then(setRows).catch((e) => { setRows([]); setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }), [course]);
  useEffect(() => { if (me.currentWorkspaceId) api<Options>('/api/v1/videos/options').then(setOpts).catch(() => undefined); }, [me.currentWorkspaceId, version]);
  useEffect(() => { if (me.currentWorkspaceId) load(); }, [load, version, me.currentWorkspaceId, tab]);
  if (!me.currentWorkspaceId) return <><div className="page-head"><h1>Class videos</h1></div><PickWorkspace text="Class videos belong to a business line." /></>;
  const courseName = (id: string) => opts?.courses.find((c) => c.value === id)?.label ?? 'Course';
  const preview = async (v: Video) => {
    try { const p = await api<{ kind: string; src: string }>(`/api/v1/videos/${v.id}/preview`, { method: 'POST' }); if (p.kind === 'link') window.open(p.src, '_blank', 'noopener'); else setPlaying({ title: v.title, ...p }); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
  };
  const move = async (v: Video, by: number) => { await api(`/api/v1/videos/${v.id}`, { method: 'PATCH', body: { position: Math.max(0, v.position + by) } }).catch(() => undefined); load(); };
  return (
    <>
      <div className="page-head">
        <div><h1>Class videos</h1><p className="muted small page-note">Recordings and lessons for each course. Customers see them in the customer portal only while their access to that course is active (Access & renewals), and you see who watched how much.</p></div>
        {tab === 'videos' && !!opts?.courses.length && <button className="btn" onClick={() => setAdding(true)}>+ Add video</button>}
      </div>
      <Tabs value={tab} onChange={setTab} items={[['videos', t('Videos')], ['recordings', t('Zoom recordings')]]} />
      {tab === 'recordings' ? <Recordings /> : <>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {opts && !opts.courses.length && <div className="card empty">No courses yet. In <Link href="/app/products">Products & prices</Link>, set a package’s access type to Course, then add its videos here.</div>}
      {!!opts?.courses.length && (
        <div className="row" style={{ marginBottom: 12 }}>
          <label className="small muted" htmlFor="vc">Course</label>
          <select id="vc" className="input" style={{ maxWidth: 320 }} value={course} onChange={(e) => setCourse(e.target.value)}><option value="">All courses</option>{opts.courses.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
        </div>
      )}
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? (opts?.courses.length ? <div className="card empty">No videos yet.</div> : null) : (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Video</th><th>Course</th><th className="num">Watched by</th><th className="num">Finished</th><th className="num">Average</th><th></th></tr></thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.id}>
                    <td data-label="Video"><b>{v.title}</b><div className="small muted">{opts?.sources.find((s) => s.value === v.source)?.label}{v.durationSec ? ` · ${mins(v.durationSec)}` : ''}{v.uploadStatus === 'review' ? ` · ${t('Waiting for your check')} (${t('Zoom recordings')})` : v.source === 'upload' && v.uploadStatus !== 'ready' ? ` · upload ${v.fileTotal ? Math.floor((v.fileBytes / v.fileTotal) * 100) : 0}% (not visible yet)` : ''}</div></td>
                    <td data-label="Course">{courseName(v.packageId)}</td>
                    <td data-label="Watched by" className="num"><button className="link-btn" onClick={() => setViewers(v)}>{v.viewers}</button></td>
                    <td data-label="Finished" className="num">{v.completed}</td>
                    <td data-label="Average" className="num">{v.viewers ? `${v.avgPercent}%` : '—'}</td>
                    <td className="row end ev-actions">
                      <button className="btn ghost sm" aria-label={`Move ${v.title} up`} onClick={() => move(v, -1)}>↑</button>
                      <button className="btn ghost sm" aria-label={`Move ${v.title} down`} onClick={() => move(v, 1)}>↓</button>
                      {(v.source !== 'upload' || v.uploadStatus === 'ready' || v.uploadStatus === 'review') && <button className="btn outline sm" onClick={() => preview(v)}>Play</button>}
                      {v.source === 'upload' && v.uploadStatus !== 'ready' && v.uploadStatus !== 'review' && <UploadButton video={v} max={opts?.maxBytes ?? 0} onDone={load} label="Resume upload" />}
                      <button className="btn ghost sm" onClick={async () => { if (await askConfirm(`Archive “${v.title}”? Customers stop seeing it; the record is kept.`)) { await api(`/api/v1/videos/${v.id}/archive`, { method: 'POST' }); load(); } }}>Archive</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>}
      {adding && opts && <AddVideo opts={opts} course={course} onClose={() => setAdding(false)} onDone={(t) => { setAdding(false); setMsg({ type: 'notice', text: t }); load(); }} />}
      {viewers && <Viewers video={viewers} onClose={() => setViewers(null)} />}
      {playing && (
        <div className="modal-bg" onClick={() => setPlaying(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h2>{playing.title}</h2>
            {playing.kind === 'file' ? <video className="ev-player" src={playing.src} controls autoPlay /> : <iframe className="ev-player" src={playing.src} title={playing.title} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />}
            <div className="row end"><button className="btn ghost" onClick={() => setPlaying(null)}>Close</button></div>
          </div>
        </div>
      )}
    </>
  );
}

/** Sends a video in 4 MB pieces; an interrupted upload continues where it stopped. */
async function uploadFile(id: string, file: File, onProgress: (pct: number) => void) {
  const state = await api<{ status: string; received: number }>(`/api/v1/videos/${id}/file`);
  let at = state.status === 'ready' ? file.size : state.received;
  while (at < file.size) {
    const end = Math.min(file.size, at + PIECE) - 1;
    const r = await apiChunk<{ status: string; received: number }>(`/api/v1/videos/${id}/file`, file.slice(at, end + 1), file.type, `bytes ${at}-${end}/${file.size}`);
    at = r.received;
    onProgress(Math.floor((at / file.size) * 100));
    if (r.status === 'ready') break;
  }
}

function UploadButton({ video, max, onDone, label }: { video: Video; max: number; onDone: () => void; label: string }) {
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState('');
  return (
    <label className="btn outline sm" style={{ cursor: 'pointer' }}>
      {pct !== null ? `${pct}%` : err ? 'Try again' : label}
      <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={async (e) => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (!file) return;
        if (file.size > max) { setErr('Too large'); return; }
        setErr(''); setPct(0);
        try { await uploadFile(video.id, file, setPct); onDone(); } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
        setPct(null);
      }} />
    </label>
  );
}

function AddVideo({ opts, course, onClose, onDone }: { opts: Options; course: string; onClose: () => void; onDone: (t: string) => void }) {
  const [f, setF] = useState({ packageId: course || opts.courses[0]?.value || '', title: '', description: '', source: 'youtube', url: '', eventId: '' });
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (f.source === 'upload' && (!file || file.size > opts.maxBytes)) { setErr(file ? 'The file is larger than 2 GB' : 'Choose the video file'); return; }
    try {
      const v = await api<Video>('/api/v1/videos', { method: 'POST', body: { packageId: f.packageId, title: f.title, description: f.description || null, source: f.source, url: f.source === 'upload' ? null : f.url, eventId: f.eventId || null } });
      if (f.source === 'upload') { setPct(0); await uploadFile(v.id, file!, setPct); }
      onDone(`“${f.title}” added.`);
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setPct(null); }
  };
  return (
    <div className="modal-bg" onClick={pct === null ? onClose : undefined}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={go}>
        <h2>Add a class video</h2>
        {err && <div className="error">{err}</div>}
        <div className="form-two">
          <div className="field"><label htmlFor="av-c">Course</label><select id="av-c" className="input" value={f.packageId} onChange={(e) => setF({ ...f, packageId: e.target.value })}>{opts.courses.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
          <div className="field"><label htmlFor="av-s">From</label><select id="av-s" className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{opts.sources.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="av-t">Title</label><input id="av-t" className="input" required minLength={2} maxLength={160} placeholder="Class 3: Lo Shu grid" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        {f.source === 'upload'
          ? <div className="field"><label htmlFor="av-f">Video file (MP4, WebM or MOV, up to 2 GB)</label><input id="av-f" className="input" type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><span className="small muted">Stored encrypted. Customers can watch it but there is no download button.</span></div>
          : <div className="field"><label htmlFor="av-u">Video address</label><input id="av-u" className="input" type="url" required maxLength={1000} placeholder={f.source === 'youtube' ? 'https://youtu.be/… (an unlisted video works best)' : f.source === 'zoom' ? 'https://zoom.us/rec/share/…' : 'https://…'} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></div>}
        <div className="field"><label htmlFor="av-d">Notes for students (optional)</label><textarea id="av-d" className="input" rows={3} maxLength={3000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        {!!opts.events.length && <div className="field"><label htmlFor="av-e">Recording of an event (optional)</label><select id="av-e" className="input" value={f.eventId} onChange={(e) => setF({ ...f, eventId: e.target.value })}><option value="">—</option>{opts.events.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>}
        {pct !== null && <div className="ev-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /><b>{pct}%</b></div>}
        <div className="row end"><button type="button" className="btn ghost" disabled={pct !== null} onClick={onClose}>Cancel</button><button className="btn" disabled={pct !== null}>{pct !== null ? 'Uploading…' : 'Add'}</button></div>
      </form>
    </div>
  );
}

function Viewers({ video, onClose }: { video: Video; onClose: () => void }) {
  const [rows, setRows] = useState<Viewer[] | null>(null);
  useEffect(() => { api<Viewer[]>(`/api/v1/videos/${video.id}/viewers`).then(setRows).catch(() => setRows([])); }, [video.id]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>Who watched “{video.title}”</h2>
        {!rows ? <div className="muted">Loading…</div> : !rows.length ? <div className="empty">Nobody has opened it yet.</div> : (
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Customer</th><th className="num">Reached</th><th className="num">Minutes</th><th className="num">Opened</th><th>Last</th></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={r.customer?.id ?? i}>
                  <td data-label="Customer">{r.customer ? <Link href={`/app/customers/${r.customer.id}`}>{r.customer.name}</Link> : '—'}<div className="small muted">{r.customer?.code}</div></td>
                  <td data-label="Reached" className="num">{r.completedAt ? <span className="badge ok">Finished</span> : `${r.percent}%`}</td>
                  <td data-label="Minutes" className="num">{Math.round(r.secondsWatched / 60)}</td>
                  <td data-label="Opened" className="num">{r.opens}×</td>
                  <td data-label="Last">{istWhen(r.lastAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <div className="row end"><button className="btn ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
