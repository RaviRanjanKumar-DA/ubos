'use client';

import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { BlockList, EC_STATUS } from '@/components/marketing/BlockList';
import { api, ApiError } from '@/lib/api';
import { fromIstInput } from '@/lib/ist';
import { EmailAbEditor, EmailAbResults, type AbReport, type AbSettings, type EmailVariant } from '@/components/marketing/EmailAb';

type Opt = { value: string; label: string };
type Block = { type: string; text?: string; label?: string; url?: string; alt?: string; link?: string; size?: number };
interface Stats { total: number; queued: number; held: number; sent: number; failed: number; bounced: number; skipped: number; opened: number; clicked: number; unsubscribed: number; openRate: number; clickRate: number; clickToOpen: number }
interface Recipient { id: string; email: string; status: string; variant: string | null; sendAt: string; sentAt: string | null; openedAt: string | null; openCount: number; clickedAt: string | null; clickCount: number; unsubscribedAt: string | null; error: string | null; leadId: string }
interface C extends AbSettings { id: string; name: string; subject: string; preheader: string | null; blocks: Block[]; brandColor: string; listId: string | null; status: string; sendMode: string; scheduledAt: string | null; preview: string; stats: Stats; links: { url: string; clicks: number }[]; recipients: Recipient[];
  variants: (EmailVariant & { preview: string })[]; ab: AbReport | null; abStatus: string | null; abWinner: string | null; abDecidedBy: string | null; abDecideAt: string | null }
type Draft = Pick<C, 'name' | 'subject' | 'preheader' | 'blocks' | 'brandColor' | 'listId' | 'abVariants' | 'abTestPct' | 'abMetric' | 'abWaitHours'>;
interface Opts { lists: Opt[]; blockTypes: Opt[]; mergeTags: Opt[] }
const NEW: Record<string, Block> = { heading: { type: 'heading', text: 'Heading' }, text: { type: 'text', text: 'Your text…' }, button: { type: 'button', label: 'Click here', url: 'https://' }, image: { type: 'image', url: 'https://', alt: '' }, divider: { type: 'divider' }, spacer: { type: 'spacer', size: 24 } };
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');

/** One campaign: the builder while it is a draft; the report once it is sent. */
export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [c, setC] = useState<C | null>(null);
  const [o, setO] = useState<Opts | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [editing, setEditing] = useState('A');
  const [aud, setAud] = useState<{ recipients: number; skipped: number } | null>(null);
  const [mode, setMode] = useState<'now' | 'scheduled' | 'best_time'>('now');
  const [at, setAt] = useState('');
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<C>(`/api/v1/email-campaigns/${id}`).then((x) => { setC(x); setD({ name: x.name, subject: x.subject, preheader: x.preheader, blocks: x.blocks, brandColor: x.brandColor, listId: x.listId, abVariants: x.abVariants, abTestPct: x.abTestPct, abMetric: x.abMetric, abWaitHours: x.abWaitHours }); }).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), [id]);
  useEffect(() => { load(); api<Opts>('/api/v1/email-campaigns/options').then(setO).catch(() => setO(null)); }, [load]);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setMsg(null);
    try { const t = await fn(); if (t) setMsg({ type: 'notice', text: t }); await load(); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setBusy(false);
  };
  const save = () => api(`/api/v1/email-campaigns/${id}`, { method: 'PATCH', body: d });
  if (!c || !d) return <>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;

  // The email being edited: version A's blocks, or a test version's own copy.
  const vi = (d.abVariants ?? []).findIndex((v) => v.key === editing);
  const own = vi >= 0 && d.abVariants![vi].blocks !== null;
  const shown = (own ? d.abVariants![vi].blocks : d.blocks) as Block[];
  const setShown = (blocks: Block[]) => (own ? setD({ ...d, abVariants: d.abVariants!.map((v, j) => (j === vi ? { ...v, blocks } : v)) }) : setD({ ...d, blocks }));
  const testing = !!d.abVariants?.length;
  if (c.status !== 'draft') return <Report c={c} busy={busy} run={run} onDuplicate={async () => { const r = await api<{ id: string }>(`/api/v1/email-campaigns/${id}/duplicate`, { method: 'POST' }); router.push(`/app/email-campaigns/${r.id}`); }} msg={msg} />;

  return (
    <>
      <div className="page-head">
        <div><h1>{d.name} <span className="badge grey">Draft</span></h1><p className="muted small page-note"><Link href="/app/email-campaigns">Email campaigns</Link></p></div>
        <div className="row">
          <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await save(); return 'Saved.'; })}>Save</button>
          <button className="btn outline" disabled={busy} onClick={() => run(async () => { await save(); const r = await api<{ sentTo: string }>(`/api/v1/email-campaigns/${id}/test`, { method: 'POST', body: {} }); return `Test sent to ${r.sentTo}.`; })}>Send a test to me</button>
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="ec-edit">
        <div>
          <div className="card">
            <div className="form-two">
              <div className="field"><label htmlFor="ec-name">Campaign name (only you see it)</label><input id="ec-name" className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={100} /></div>
              <div className="field"><label htmlFor="ec-color">Colour</label><div className="row"><input id="ec-color" type="color" value={d.brandColor} onChange={(e) => setD({ ...d, brandColor: e.target.value })} aria-label="Brand colour" /><span className="small muted">{d.brandColor}</span></div></div>
            </div>
            <div className="field"><label htmlFor="ec-subject">Subject</label><input id="ec-subject" className="input" value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} maxLength={200} /></div>
            <div className="field"><label htmlFor="ec-pre">Preview text (shown after the subject in the inbox)</label><input id="ec-pre" className="input" value={d.preheader ?? ''} onChange={(e) => setD({ ...d, preheader: e.target.value })} maxLength={200} /></div>
            <p className="small muted" style={{ margin: 0 }}>Personalise with {o?.mergeTags.map((t) => `{{${t.value}}}`).join(', ')} · **bold** · [link text](https://…)</p>
          </div>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Email{testing && ` · version ${own ? editing : 'A'}`}</h2>
              <div className="chips">{o?.blockTypes.map((t) => <button type="button" key={t.value} className="chip" onClick={() => setShown([...shown, { ...NEW[t.value] }])}>+ {t.label}</button>)}</div>
            </div>
            {testing && editing !== 'A' && !own && <p className="small muted">Version {editing} uses the same email as A. Tick “Its own email” in the A/B test card to change it.</p>}
            <BlockList blocks={shown} onChange={setShown} label={(b) => o?.blockTypes.find((t) => t.value === b.type)?.label ?? b.type} render={(b, set) => (
              <>
                {(b.type === 'heading') && <input className="input" aria-label="Heading text" value={b.text ?? ''} onChange={(e) => set({ ...b, text: e.target.value })} maxLength={200} />}
                {b.type === 'text' && <textarea className="input" aria-label="Text" rows={4} value={b.text ?? ''} onChange={(e) => set({ ...b, text: e.target.value })} maxLength={5000} />}
                {b.type === 'button' && <div className="form-two"><input className="input" aria-label="Button label" value={b.label ?? ''} onChange={(e) => set({ ...b, label: e.target.value })} maxLength={80} /><input className="input" aria-label="Button link" placeholder="https://" value={b.url ?? ''} onChange={(e) => set({ ...b, url: e.target.value })} /></div>}
                {b.type === 'image' && <div className="form-two"><input className="input" aria-label="Picture link" placeholder="https://…/picture.jpg" value={b.url ?? ''} onChange={(e) => set({ ...b, url: e.target.value })} /><input className="input" aria-label="Picture description" placeholder="Description (for screen readers)" value={b.alt ?? ''} onChange={(e) => set({ ...b, alt: e.target.value })} maxLength={200} /></div>}
                {b.type === 'spacer' && <input type="range" min={8} max={80} value={b.size ?? 24} aria-label="Space height" onChange={(e) => set({ ...b, size: Number(e.target.value) })} />}
              </>
            )} />
          </div>
          <EmailAbEditor value={{ abVariants: d.abVariants, abTestPct: d.abTestPct, abMetric: d.abMetric, abWaitHours: d.abWaitHours }} onChange={(ab) => { setD({ ...d, ...ab }); if (mode === 'best_time' && ab.abVariants?.length) setMode('now'); }}
            subject={d.subject} preheader={d.preheader} blocks={d.blocks} editing={editing} onEdit={setEditing} />
        </div>
        <div className="ec-side">
          <div className="card">
            <h2>Who gets it</h2>
            <div className="field"><label htmlFor="ec-list">Lead list or segment</label>
              <select id="ec-list" className="input" value={d.listId ?? ''} onChange={(e) => { setD({ ...d, listId: e.target.value || null }); setAud(null); }}><option value="">Every lead of this business line</option>{o?.lists.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select>
            </div>
            <button className="btn sm outline" disabled={busy} onClick={() => run(async () => { await save(); setAud(await api(`/api/v1/email-campaigns/${id}/audience`, { method: 'POST' })); })}>Count recipients</button>
            {aud && <p className="small"><b>{aud.recipients}</b> people will get it. <span className="muted">{aud.skipped} left out (no email, opted out, bounced before, or a repeat).</span></p>}
            <h2 style={{ marginTop: 16 }}>When</h2>
            <div className="ec-modes">
              {([['now', 'Send now'], ['scheduled', 'At a set time'], ['best_time', 'Best time for each person']] as const).filter(([v]) => !(testing && v === 'best_time')).map(([v, l]) => <label key={v} className="row small"><input type="radio" name="ec-mode" checked={mode === v} onChange={() => setMode(v)} /> {l}</label>)}
            </div>
            {mode === 'scheduled' && <input className="input" type="datetime-local" aria-label="Send at (India time)" value={at} onChange={(e) => setAt(e.target.value)} />}
            {mode === 'best_time' && <p className="small muted">Each person gets it within 24 hours, at the hour they usually open emails (8 am–9 pm; 10 am when we do not know yet).</p>}
            <button className="btn" style={{ marginTop: 12, width: '100%', justifyContent: 'center' }} disabled={busy || (mode === 'scheduled' && !at)} onClick={async () => {
              if (!(await askConfirm(mode === 'now' ? 'Send this campaign now?' : mode === 'scheduled' ? `Schedule for ${at.replace('T', ' ')}?` : 'Send at each person’s best time?'))) return;
              run(async () => { await save(); const r = await api<{ recipients: number; inTest?: number; held?: number }>(`/api/v1/email-campaigns/${id}/send`, { method: 'POST', body: { mode, ...(mode === 'scheduled' ? { scheduledAt: fromIstInput(at).toISOString() } : {}) } }); return r.held ? `Test started: ${r.inTest} people get a version now, ${r.held} get the winner later.` : `Queued for ${r.recipients} people.`; });
            }}>{mode === 'now' ? 'Send now' : 'Schedule'}</button>
          </div>
          <div className="card">
            <h2>Preview{testing && ` · version ${editing}`}</h2>
            <p className="small muted" style={{ marginTop: -6 }}>Save to refresh the preview.</p>
            <iframe title="Email preview" className="ec-preview" sandbox="" srcDoc={c.variants.find((v) => v.key === editing)?.preview ?? c.preview} />
          </div>
        </div>
      </div>
    </>
  );
}

function Report({ c, busy, run, onDuplicate, msg }: { c: C; busy: boolean; run: (fn: () => Promise<string | void>) => void; onDuplicate: () => void; msg: { type: 'error' | 'notice'; text: string } | null }) {
  const s = c.stats;
  return (
    <>
      <div className="page-head">
        <div><h1>{c.name} <span className={`badge ${EC_STATUS[c.status]?.[1] ?? 'grey'}`}>{EC_STATUS[c.status]?.[0]}</span></h1><p className="muted small page-note"><Link href="/app/email-campaigns">Email campaigns</Link> · {c.subject}{c.sendMode === 'best_time' ? ' · best time per person' : c.scheduledAt ? ` · scheduled ${when(c.scheduledAt)}` : ''}</p></div>
        <div className="row">
          {(c.status === 'scheduled' || c.status === 'sending') && <button className="btn ghost" disabled={busy} onClick={async () => { if (await askConfirm('Stop the emails not sent yet?')) run(async () => { const r = await api<{ notSent: number }>(`/api/v1/email-campaigns/${c.id}/cancel`, { method: 'POST' }); return `Stopped. ${r.notSent} email(s) will not be sent.`; }); }}>Stop</button>}
          <button className="btn outline" onClick={onDuplicate}>Duplicate</button>
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="ec-kpis">
        <div className="card"><span className="small muted">Sent</span><b>{s.sent}</b><span className="small muted">of {s.total}{s.queued ? ` · ${s.queued} waiting` : ''}{s.held ? ` · ${s.held} wait for the winner` : ''}</span></div>
        <div className="card"><span className="small muted">Opened</span><b>{s.openRate}%</b><span className="small muted">{s.opened} people</span></div>
        <div className="card"><span className="small muted">Clicked</span><b>{s.clickRate}%</b><span className="small muted">{s.clicked} people · {s.clickToOpen}% of openers</span></div>
        <div className="card"><span className="small muted">Unsubscribed</span><b>{s.unsubscribed}</b><span className="small muted">{s.bounced} bounced · {s.failed} failed · {s.skipped} skipped</span></div>
      </div>
      {c.ab && <EmailAbResults ab={c.ab} metric={c.abMetric} status={c.abStatus} winner={c.abWinner} decidedBy={c.abDecidedBy} decideAt={c.abDecideAt} busy={busy}
        onPick={async (k) => { if (await askConfirm(`Send version ${k} to the ${c.ab!.held} people still waiting?`)) run(async () => { const r = await api<{ released: number }>(`/api/v1/email-campaigns/${c.id}/ab/winner`, { method: 'POST', body: { key: k } }); return `Version ${k} is going to ${r.released} more people.`; }); }} />}
      <div className="ec-edit">
        <div className="card">
          <h2>Recipients</h2>
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Email</th><th>Status</th><th>Opened</th><th>Clicked</th></tr></thead>
              <tbody>{c.recipients.map((r) => (
                <tr key={r.id}>
                  <td data-label="Email"><Link href={`/app/leads/${r.leadId}`}>{r.email}</Link>{r.unsubscribedAt && <span className="badge bad" style={{ marginLeft: 6 }}>Unsubscribed</span>}</td>
                  <td data-label="Status" className="small">{r.variant && <span className="badge grey" style={{ marginRight: 6 }}>{r.variant}</span>}{r.status === 'held' ? 'Waiting for the winner' : r.status === 'queued' ? `Waiting · ${when(r.sendAt)}` : r.status === 'sent' ? `Sent ${when(r.sentAt)}` : `${r.status}${r.error ? `: ${r.error}` : ''}`}</td>
                  <td data-label="Opened" className="small">{r.openedAt ? `${when(r.openedAt)}${r.openCount > 1 ? ` (${r.openCount}×)` : ''}` : '—'}</td>
                  <td data-label="Clicked" className="small">{r.clickedAt ? `${when(r.clickedAt)}${r.clickCount > 1 ? ` (${r.clickCount}×)` : ''}` : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
        <div className="ec-side">
          <div className="card"><h2>Links clicked</h2>{!c.links.length ? <p className="small muted">No clicks yet.</p> : <ul className="ec-links">{c.links.map((l) => <li key={l.url}><span className="small">{l.url.replace(/[?&]utm_[^&]+/g, '').slice(0, 80)}</span><b>{l.clicks}</b></li>)}</ul>}</div>
          <div className="card"><h2>Email</h2><iframe title="Email preview" className="ec-preview" sandbox="" srcDoc={c.preview} /></div>
        </div>
      </div>
    </>
  );
}
