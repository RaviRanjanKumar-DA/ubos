'use client';

import { useEffect, useState } from 'react';
import { API_URL } from '@/lib/api';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';

interface PubField { name: string; label: string; required: boolean; placeholder: string; type: string; options: string[] }
interface PubForm { organization: string; fields: PubField[]; submitLabel: string; privacy?: { required: boolean; text: string | null; url: string | null } }
const ATTR = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'];

/** A web form of the organization, drawn on a landing page or website. It sends where the visitor came from. */
export function EnquiryForm({ org, formSlug, lpSlug, variant }: { org: string; formSlug: string; lpSlug?: string; variant?: string }) {
  const url = `${API_URL}/public/forms/${encodeURIComponent(org)}/${encodeURIComponent(formSlug)}`;
  const [def, setDef] = useState<PubForm | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const human = useHumanCheck();
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });
  useEffect(() => { fetch(url).then(async (r) => (r.ok ? setDef(await r.json()) : setState({ kind: 'error', text: 'The form is not available right now.' }))).catch(() => setState({ kind: 'error', text: 'The form could not be loaded.' })); }, [url]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: 'sending' });
    const q = new URLSearchParams(window.location.search);
    const attribution = { ...Object.fromEntries(ATTR.map((k) => [k, q.get(k)]).filter(([, v]) => v)), ...(document.referrer ? { referrer: document.referrer.slice(0, 300) } : {}), landing_page: window.location.href.split('#')[0].slice(0, 300) };
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, ...attribution, ...(lpSlug ? { _lp: lpSlug, _lpv: variant } : {}), ...visitor(), ...human.fields() }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) human.reset();
      if (!r.ok) return setState({ kind: 'error', text: b.message ?? 'Please check your answers and try again.' });
      if (b.redirectUrl) { window.location.href = b.redirectUrl; return; }
      setState({ kind: 'done', text: b.message ?? 'Thank you! We will contact you soon.' });
    } catch { setState({ kind: 'error', text: 'Could not send. Please try again.' }); }
  };
  if (state.kind === 'done') return <div className="lp-form lp-center"><div className="lp-tick">✓</div><h2>{state.text}</h2></div>;
  if (!def) return <div className="lp-form lp-muted">{state.text ?? 'Loading…'}</div>;
  return (
    <form className="lp-form" onSubmit={submit}>
      {state.kind === 'error' && <div className="error">{state.text}</div>}
      {def.fields.map((f) => (
        <div key={f.name} className="field">
          <label htmlFor={`lp-${f.name}`}>{f.label}{f.required && ' *'}</label>
          {f.type === 'textarea' ? <textarea id={`lp-${f.name}`} className="input" rows={3} required={f.required} placeholder={f.placeholder} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            : f.type === 'dropdown' ? <select id={`lp-${f.name}`} className="input" required={f.required} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}><option value="">Choose…</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
            : <input id={`lp-${f.name}`} className="input" required={f.required} placeholder={f.placeholder} type={f.type === 'phone' ? 'tel' : f.type === 'email' ? 'email' : f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />}
        </div>
      ))}
      <HumanCheck check={human} />
      {def.privacy && (def.privacy.required || def.privacy.text) && (
        <label className="row small lp-consent"><input type="checkbox" required={def.privacy.required} checked={values._consent === true} onChange={(e) => setValues({ ...values, _consent: e.target.checked })} /> <span>I agree to {def.organization} using my details to contact me about this enquiry{def.privacy.url ? <>, as in the <a href={def.privacy.url} target="_blank" rel="noreferrer">privacy notice</a></> : ''}.{def.privacy.required && ' *'}</span></label>
      )}
      <button className="lp-btn lp-wide" disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending…' : def.submitLabel || 'Send'}</button>
    </form>
  );
}

/** The visitor counter's id (6.4), when it runs on the page, so the lead shows which pages the person read. */
const visitor = () => { const v = (window as { __ubosVid?: unknown }).__ubosVid; return typeof v === 'string' ? { _vid: v } : {}; };
