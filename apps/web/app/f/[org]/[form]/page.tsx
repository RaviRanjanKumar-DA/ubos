'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { API_URL } from '@/lib/api';

interface PubField { name: string; label: string; required: boolean; placeholder: string; type: string; options: string[] }
interface PubForm { organization: string; title: string; description: string | null; fields: PubField[]; submitLabel: string; color: string; privacy?: { required: boolean; text: string | null; url: string | null; version: number; grievance: { name: string; email: string | null; phone: string | null } | null } }

/** Public hosted form (no sign-in). ?embed=1 hides the page frame for iframes. */
function HostedForm() {
  const { org, form } = useParams<{ org: string; form: string }>();
  const params = useSearchParams();
  const embed = params.get('embed') === '1';
  const [def, setDef] = useState<PubForm | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });
  const url = `${API_URL}/public/forms/${encodeURIComponent(org)}/${encodeURIComponent(form)}`;
  useEffect(() => {
    fetch(url).then(async (r) => (r.ok ? setDef(await r.json()) : setState({ kind: 'error', text: 'This form is not available.' }))).catch(() => setState({ kind: 'error', text: 'This form could not be loaded.' }));
  }, [url]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ kind: 'sending' });
    const utm = { ...Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'].map((k) => [k, params.get(k)]).filter(([, v]) => v)), ...(document.referrer ? { referrer: document.referrer.slice(0, 300) } : {}), ...(/^[A-Za-z0-9-]{16,64}$/.test(params.get('vid') ?? '') ? { _vid: params.get('vid') } : {}) };
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, ...utm }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) return setState({ kind: 'error', text: b.message ?? 'Please check your answers and try again.' });
      // Only real web addresses: a javascript: link here would run on this site.
      if (typeof b.redirectUrl === 'string' && /^https?:\/\//i.test(b.redirectUrl)) { (window.top ?? window).location.href = b.redirectUrl; return; }
      setState({ kind: 'done', text: b.message });
    } catch { setState({ kind: 'error', text: 'Could not send. Please try again.' }); }
  }

  const color = def?.color ?? '#5b3cc4';
  return (
    <div className={embed ? 'pub-wrap embed' : 'pub-wrap'}>
      <div className="pub-form" style={{ borderTop: `4px solid ${color}` }}>
        {!def && state.kind !== 'error' && <div className="muted">Loading…</div>}
        {!def && state.kind === 'error' && <div className="error">{state.text}</div>}
        {def && state.kind === 'done' && <div style={{ textAlign: 'center', padding: '24px 0' }}><div style={{ fontSize: 40, color }}>✓</div><h2>{state.text}</h2></div>}
        {def && state.kind !== 'done' && (
          <form onSubmit={submit}>
            <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>{def.title}</h1>
            {def.description && <p className="muted" style={{ marginTop: 0 }}>{def.description}</p>}
            {def.fields.map((f) => (
              <div key={f.name} className="field">
                <label htmlFor={f.name}>{f.label}{f.required && ' *'}</label>
                {f.type === 'textarea' ? <textarea id={f.name} className="input" style={{ height: 80, paddingTop: 8 }} required={f.required} placeholder={f.placeholder} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
                  : f.type === 'dropdown' ? <select id={f.name} className="input" required={f.required} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}><option value="">Choose…</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
                  : f.type === 'checkbox' ? <label className="row small"><input id={f.name} type="checkbox" checked={values[f.name] === true} onChange={(e) => setValues({ ...values, [f.name]: e.target.checked })} /> Yes</label>
                  : <input id={f.name} className="input" required={f.required} placeholder={f.placeholder}
                      type={f.type === 'phone' ? 'tel' : f.type === 'email' ? 'email' : f.type === 'number' || f.type === 'currency' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                      autoComplete={f.name === 'name' ? 'name' : f.name === 'mobile' ? 'tel' : f.name === 'email' ? 'email' : f.name === 'city' ? 'address-level2' : undefined}
                      value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />}
              </div>
            ))}
            {/* Honeypot: hidden from people, bots fill it */}
            <input type="text" name="_hp" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }} onChange={(e) => setValues({ ...values, _hp: e.target.value })} />
            {def.privacy && (def.privacy.required || def.privacy.text) && (
              <div className="pub-consent">
                {def.privacy.text && <details><summary>Privacy notice</summary><div className="pub-notice">{def.privacy.text}</div>{def.privacy.grievance && <p className="small muted">Questions or complaints about your data: {def.privacy.grievance.name}{def.privacy.grievance.email ? ', ' + def.privacy.grievance.email : ''}{def.privacy.grievance.phone ? ', ' + def.privacy.grievance.phone : ''}</p>}</details>}
                <label className="row small"><input type="checkbox" required={def.privacy.required} checked={values._consent === true} onChange={(e) => setValues({ ...values, _consent: e.target.checked })} /> <span>I agree to {def.organization} using my details to contact me about this enquiry, as described in the {def.privacy.url ? <a href={def.privacy.url} target="_blank" rel="noreferrer">privacy notice</a> : 'privacy notice'}.{def.privacy.required && ' *'}</span></label>
                <label className="row small"><input type="checkbox" checked={values._marketing === true} onChange={(e) => setValues({ ...values, _marketing: e.target.checked })} /> <span>Also send me offers and updates (optional)</span></label>
              </div>
            )}
            {state.kind === 'error' && <div className="error">{state.text}</div>}
            <button className="btn" style={{ width: '100%', background: color, borderColor: color }} disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending…' : def.submitLabel}</button>
            <p className="small muted" style={{ textAlign: 'center', marginBottom: 0 }}>{def.organization} · your details are used only to contact you about this enquiry.</p>
          </form>
        )}
      </div>
    </div>
  );
}

export default function HostedFormPage() {
  return <Suspense fallback={null}><HostedForm /></Suspense>;
}
