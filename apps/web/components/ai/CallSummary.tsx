'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';

const SENT: Record<string, { label: string; cls: string }> = { positive: { label: 'Positive', cls: 'ok' }, neutral: { label: 'Neutral', cls: 'grey' }, negative: { label: 'Negative', cls: 'bad' } };

/** The AI summary shown under a call, with its sentiment and next steps. */
export function CallSummaryView({ summary, sentiment, nextSteps }: { summary: string; sentiment: string | null; nextSteps: string[] }) {
  const s = SENT[sentiment ?? 'neutral'] ?? SENT.neutral;
  return (
    <div className="ai-summary small">
      <span className={`badge ${s.cls}`}>{s.label}</span> {summary}
      {!!nextSteps.length && <ul>{nextSteps.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}

/** Summarize a call with AI: uses the provider's text, or the conversation / notes pasted here. */
export function SummarizeDialog({ callId, hasTranscript, title, onClose, onDone }: { callId: string; hasTranscript: boolean; title: string; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(`/api/v1/calls/${callId}/summary`, { method: 'POST', body: text.trim() ? { transcript: text.trim() } : {} }); onDone(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={go}>
        <h2>Summarize call with {title}</h2>
        {err && <div className="error">{err}</div>}
        <p className="small muted">{hasTranscript ? 'Your calling provider sent the conversation text. Claude writes the summary, the customer’s mood and next steps, and adds them to the lead’s journey.' : 'Paste the conversation or your notes from the call. Claude writes the summary, the customer’s mood and next steps, and adds them to the lead’s journey.'}</p>
        {!hasTranscript && <div className="field"><label htmlFor="cs-t">Conversation or notes</label><textarea id="cs-t" className="input" rows={8} required minLength={40} maxLength={60000} value={text} onChange={(e) => setText(e.target.value)} /></div>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Summarizing…' : 'Summarize'}</button></div>
      </form>
    </div>
  );
}
