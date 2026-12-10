'use client';

import { useState } from 'react';

export interface HelpLine { id: string; name: string; title: string | null; intro: string | null; ticketForm: boolean }
export interface Privacy { required: boolean; text: string | null; url: string | null }

/** "Ask a question" on the public help centre: becomes a support ticket, answered by email. */
export function AskForm({ base, org, lines, privacy, lineId, articleId, onClose }: { base: string; org: string; lines: HelpLine[]; privacy: Privacy; lineId?: string; articleId?: string; onClose: () => void }) {
  const open = lines.filter((l) => l.ticketForm);
  const [v, setV] = useState({ lineId: lineId && open.some((l) => l.id === lineId) ? lineId : open.length === 1 ? open[0].id : '', name: '', email: '', mobile: '', subject: '', description: '', _hp: '', _consent: false });
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setState({ kind: 'sending' });
    try {
      const r = await fetch(`${base}/tickets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, mobile: v.mobile || undefined, ...(articleId ? { articleId } : {}) }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) return setState({ kind: 'error', text: r.status === 429 ? 'Too many questions from here. Please wait a minute and try again.' : b.message ?? 'Please check your details and try again.' });
      setState({ kind: 'done', text: b.number ? `Your question is ticket #${b.number}. We will reply by email.` : 'Thank you. We will reply by email.' });
    } catch { setState({ kind: 'error', text: 'Could not send. Please try again.' }); }
  };

  if (state.kind === 'done') return <div className="card help-done"><div className="help-tick">✓</div><h2>We have your question</h2><p className="muted">{state.text}</p></div>;
  return (
    <form className="card help-ask" onSubmit={submit}>
      <h2 className="form-head">Ask {org}</h2>
      {open.length > 1 && <div className="field"><label htmlFor="h-line">What is it about? *</label><select id="h-line" className="input" required value={v.lineId} onChange={set('lineId')}><option value="">Choose…</option>{open.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
      <div className="field"><label htmlFor="h-name">Your name *</label><input id="h-name" className="input" required minLength={2} maxLength={120} autoComplete="name" value={v.name} onChange={set('name')} /></div>
      <div className="field"><label htmlFor="h-email">Email *</label><input id="h-email" className="input" type="email" required maxLength={160} autoComplete="email" value={v.email} onChange={set('email')} /></div>
      <div className="field"><label htmlFor="h-mob">Mobile</label><input id="h-mob" className="input" type="tel" maxLength={20} autoComplete="tel" value={v.mobile} onChange={set('mobile')} /></div>
      <div className="field"><label htmlFor="h-sub">Subject *</label><input id="h-sub" className="input" required minLength={3} maxLength={160} value={v.subject} onChange={set('subject')} /></div>
      <div className="field"><label htmlFor="h-desc">Your question *</label><textarea id="h-desc" className="input" rows={5} required minLength={5} maxLength={5000} value={v.description} onChange={set('description')} /></div>
      <input type="text" name="_hp" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }} value={v._hp} onChange={set('_hp')} />
      {(privacy.required || privacy.text) && (
        <div className="pub-consent">
          {privacy.text && <details><summary>Privacy notice</summary><div className="pub-notice">{privacy.text}</div></details>}
          <label className="row small"><input type="checkbox" required={privacy.required} checked={v._consent} onChange={set('_consent')} /> <span>I agree to {org} using my details to answer this question, as described in the {privacy.url ? <a href={privacy.url} target="_blank" rel="noreferrer">privacy notice</a> : 'privacy notice'}.{privacy.required && ' *'}</span></label>
        </div>
      )}
      {state.kind === 'error' && <div className="error">{state.text}</div>}
      <div className="row"><button className="btn" disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending…' : 'Send question'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
    </form>
  );
}
