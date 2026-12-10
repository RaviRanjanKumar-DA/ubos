'use client';

import { useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { api, ApiError } from '@/lib/api';

interface Win { percent: number; label: 'High' | 'Medium' | 'Low'; factors: { text: string; effect: 'up' | 'down' }[]; nextAction: string }
const CHANNELS = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' };
const TONES = { friendly: 'Friendly', formal: 'Formal', short: 'Short and direct' };
const LANGS = { english: 'English', hindi: 'Hindi', hinglish: 'Hinglish' };

/** Lead page: win chance with its reasons and the next best action; “Write with AI” when the assistant is on. */
export function LeadAssistant({ leadId, workspace }: { leadId: string; workspace: string }) {
  const { can } = useShell();
  const [win, setWin] = useState<Win | null>(null);
  const [aiOn, setAiOn] = useState(false);
  const [why, setWhy] = useState(false);
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    api<Win>(`/api/v1/leads/${leadId}/win-chance`, { workspace }).then(setWin).catch(() => setWin(null));
    api<{ enabled: boolean }>('/api/v1/ai/status').then((r) => setAiOn(r.enabled)).catch(() => setAiOn(false));
  }, [leadId, workspace]);
  if (!win) return null;
  return (
    <div className="card ai-card" style={{ marginTop: 14 }}>
      <div className="ai-head">
        <div className={`ai-win ai-${win.label.toLowerCase()}`} aria-label={`Win chance ${win.percent}%`}><b>{win.percent}%</b><span>win chance</span></div>
        <div className="ai-next">
          <span className="small muted">Next best action</span>
          <b>{win.nextAction}</b>
          <button className="link-btn small" onClick={() => setWhy(!why)}>{why ? 'Hide reasons' : 'Why?'}</button>
        </div>
        {aiOn && can('crm.lead.update') && <button className="btn sm outline" onClick={() => setWriting(true)}>✨ Write with AI</button>}
      </div>
      {why && <ul className="ai-factors">{win.factors.map((f) => <li key={f.text} className={f.effect === 'up' ? 'up' : 'down'}><span aria-hidden="true">{f.effect === 'up' ? '▲' : '▼'}</span> {f.text}</li>)}</ul>}
      {writing && <Writer leadId={leadId} workspace={workspace} onClose={() => setWriting(false)} />}
    </div>
  );
}

function Writer({ leadId, workspace, onClose }: { leadId: string; workspace: string; onClose: () => void }) {
  const [f, setF] = useState({ channel: 'whatsapp', purpose: '', tone: 'friendly', language: 'english', notes: '' });
  const [out, setOut] = useState<{ subject: string | null; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); setCopied(false);
    try { setOut(await api('/api/v1/ai/write', { method: 'POST', workspace, body: { leadId, ...f, notes: f.notes || undefined } })); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
    setBusy(false);
  };
  const copy = () => { navigator.clipboard?.writeText(out?.subject ? `${out.subject}\n\n${out.body}` : out?.body ?? ''); setCopied(true); };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={go}>
        <h2>Write with AI</h2>
        <p className="small muted">Claude drafts it from this lead’s stage, notes and last call. Read it and change anything before you send it.</p>
        {err && <div className="error">{err}</div>}
        <div className="form-two">
          <div className="field"><label htmlFor="aw-ch">Channel</label><select id="aw-ch" className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="aw-lang">Language</label><select id="aw-lang" className="input" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>{Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="aw-p">What should it do?</label><input id="aw-p" className="input" required minLength={3} maxLength={300} placeholder="Follow up on the quotation and ask for a meeting time" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} /></div>
        <div className="form-two">
          <div className="field"><label htmlFor="aw-t">Tone</label><select id="aw-t" className="input" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })}>{Object.entries(TONES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="aw-n">Points to include (optional)</label><input id="aw-n" className="input" maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        </div>
        {out && (
          <div className="ai-draft">
            {out.subject && <div className="small"><b>Subject:</b> {out.subject}</div>}
            <p style={{ whiteSpace: 'pre-wrap' }}>{out.body}</p>
          </div>
        )}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Close</button>
          {out && <button type="button" className="btn outline" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>}
          <button className="btn" disabled={busy}>{busy ? 'Writing…' : out ? 'Write again' : 'Write'}</button>
        </div>
      </form>
    </div>
  );
}
