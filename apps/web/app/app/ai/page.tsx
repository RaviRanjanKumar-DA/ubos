'use client';

import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { api, ApiError } from '@/lib/api';

interface S {
  isEnabled: boolean; model: string; monthlyLimit: number; hasKey: boolean; keyHint: string | null; models: { value: string; label: string }[];
  usage: { requests: number; callSummaries: number; messages: number; failed: number; inputTokens: number; outputTokens: number };
}

/** Settings → AI assistant: the organization's own Claude key, model, monthly limit, and this month's use. */
export default function AiSettingsPage() {
  const { version } = useShell();
  const [s, setS] = useState<S | null>(null);
  const [f, setF] = useState({ apiKey: '', model: 'claude-opus-5-5', isEnabled: false, monthlyLimit: 500 });
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => {
    api<S>('/api/v1/ai/settings').then((r) => { setS(r); setF({ apiKey: '', model: r.model, isEnabled: r.isEnabled, monthlyLimit: r.monthlyLimit }); })
      .catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
  }, []);
  useEffect(() => { load(); }, [load, version]);
  const save = async (e: React.FormEvent, extra: { removeKey?: boolean } = {}) => {
    e.preventDefault(); setBusy('save'); setMsg(null);
    try { await api('/api/v1/ai/settings', { method: 'PUT', body: { model: f.model, isEnabled: extra.removeKey ? false : f.isEnabled, monthlyLimit: f.monthlyLimit, ...(f.apiKey ? { apiKey: f.apiKey } : {}), ...extra } }); setMsg({ type: 'notice', text: extra.removeKey ? 'Key removed; the assistant is off.' : 'Saved.' }); load(); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
    setBusy('');
  };
  const test = async () => {
    setBusy('test'); setMsg(null);
    try { await api('/api/v1/ai/settings/test', { method: 'POST', body: { ...(f.apiKey ? { apiKey: f.apiKey } : {}), model: f.model } }); setMsg({ type: 'notice', text: 'Claude answered: the key works.' }); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
    setBusy('');
  };
  if (!s) return <><h1>AI assistant</h1>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;
  return (
    <>
      <div className="page-head"><div><h1>AI assistant</h1><p className="muted small page-note">Call summaries and “Write with AI” use your organization’s own Claude key, billed by Anthropic to your account. UBOS keeps the key encrypted and keeps no copy of what is sent or written, only a count for the monthly limit. Win chance and next best action on each lead are worked out inside UBOS and need no key.</p></div></div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <form className="card" onSubmit={(e) => save(e)}>
        <div className="field">
          <label htmlFor="ai-key">Claude API key</label>
          <input id="ai-key" className="input" type="password" autoComplete="off" placeholder={s.hasKey ? `Saved (ends in ${s.keyHint}); type a new one to replace it` : 'sk-ant-…'} value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value.trim() })} />
          <span className="small muted">Create one in the Anthropic Console (console.anthropic.com) → API keys. Set a spend limit there too.</span>
        </div>
        <div className="form-two">
          <div className="field"><label htmlFor="ai-model">Model</label><select id="ai-model" className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}>{s.models.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
          <div className="field"><label htmlFor="ai-lim">Requests per month (whole organization)</label><input id="ai-lim" className="input" type="number" min={10} max={100000} value={f.monthlyLimit} onChange={(e) => setF({ ...f, monthlyLimit: Number(e.target.value) })} /></div>
        </div>
        <label className="row small" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}><input type="checkbox" checked={f.isEnabled} onChange={(e) => setF({ ...f, isEnabled: e.target.checked })} /> Assistant is on (summaries on the Calls page, “Write with AI” on leads)</label>
        <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
          <button className="btn" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn outline" disabled={!!busy || (!f.apiKey && !s.hasKey)} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test the key'}</button>
          {s.hasKey && <button type="button" className="btn ghost" disabled={!!busy} onClick={(e) => save(e as unknown as React.FormEvent, { removeKey: true })}>Remove key</button>}
        </div>
      </form>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>This month</h2>
        <div className="roi-tiles">
          <div className="card"><span className="small muted">Requests</span><b>{s.usage.requests} / {s.monthlyLimit}</b></div>
          <div className="card"><span className="small muted">Call summaries</span><b>{s.usage.callSummaries}</b></div>
          <div className="card"><span className="small muted">Messages written</span><b>{s.usage.messages}</b></div>
          <div className="card"><span className="small muted">Failed</span><b className={s.usage.failed ? 'roi-bad' : ''}>{s.usage.failed}</b></div>
        </div>
        <p className="small muted">Tokens: {s.usage.inputTokens.toLocaleString('en-IN')} in, {s.usage.outputTokens.toLocaleString('en-IN')} out. Anthropic bills these to your key.</p>
      </div>
    </>
  );
}
