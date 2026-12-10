'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { API_URL } from '@/lib/api';

type Block = { type: string; headline?: string; sub?: string; image?: string; button?: string; text?: string; items?: string[]; url?: string; alt?: string; quote?: string; author?: string; formSlug?: string; label?: string };
interface Page { organization: string; title: string; slug: string; blocks: Block[]; brandColor: string; seoTitle: string; seoDescription: string | null }
interface PubField { name: string; label: string; required: boolean; placeholder: string; type: string; options: string[] }
interface PubForm { organization: string; fields: PubField[]; submitLabel: string; privacy?: { required: boolean; text: string | null; url: string | null } }
const ATTR = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'];

/** A published landing page (no sign-in). The enquiry form sends where the visitor came from. */
export default function LandingPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  const [p, setP] = useState<Page | null>(null);
  const [gone, setGone] = useState('');
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fetch(`${API_URL}/public/lp/${encodeURIComponent(org)}/${encodeURIComponent(slug)}`).then(async (r) => {
      if (!r.ok) return setGone('This page is not available.');
      const b = (await r.json()) as Page;
      setP(b);
      document.title = b.seoTitle;
      if (b.seoDescription) { let m = document.querySelector('meta[name="description"]'); if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'description'); document.head.appendChild(m); } m.setAttribute('content', b.seoDescription); }
    }).catch(() => setGone('This page could not be loaded.'));
  }, [org, slug]);
  if (gone) return <div className="lp-shell"><div className="lp-section lp-center"><h1>Not available</h1><p>{gone}</p></div></div>;
  if (!p) return <div className="lp-shell"><div className="lp-center lp-muted">Loading…</div></div>;
  const style = { '--lp': p.brandColor } as React.CSSProperties;
  const toForm = () => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="lp-shell" style={style}>
      {p.blocks.map((b, i) => {
        if (b.type === 'hero') return (
          <header key={i} className="lp-hero" style={b.image ? { backgroundImage: `linear-gradient(rgba(20,16,40,.55), rgba(20,16,40,.55)), url("${encodeURI(b.image)}")` } : undefined}>
            <div className="lp-section"><h1>{b.headline}</h1>{b.sub && <p>{b.sub}</p>}{b.button && p.blocks.some((x) => x.type === 'form') && <button className="lp-btn" onClick={toForm}>{b.button}</button>}</div>
          </header>
        );
        if (b.type === 'text') return <section key={i} className="lp-section"><p className="lp-text">{b.text}</p></section>;
        if (b.type === 'bullets') return <section key={i} className="lp-section"><ul className="lp-bullets">{(b.items ?? []).map((x, j) => <li key={j}>{x}</li>)}</ul></section>;
        if (b.type === 'image') return <section key={i} className="lp-section"><img className="lp-img" src={b.url} alt={b.alt ?? ''} /></section>;
        if (b.type === 'testimonial') return <section key={i} className="lp-section"><blockquote className="lp-quote">“{b.quote}”<cite>— {b.author}</cite></blockquote></section>;
        if (b.type === 'button') return <section key={i} className="lp-section lp-center"><a className="lp-btn" href={b.url} rel="noopener">{b.label}</a></section>;
        if (b.type === 'form') return <section key={i} className="lp-section" ref={formRef}><EnquiryForm org={org} formSlug={b.formSlug!} lpSlug={p.slug} /></section>;
        return null;
      })}
      <footer className="lp-foot">{p.organization}</footer>
    </div>
  );
}

function EnquiryForm({ org, formSlug, lpSlug }: { org: string; formSlug: string; lpSlug: string }) {
  const url = `${API_URL}/public/forms/${encodeURIComponent(org)}/${encodeURIComponent(formSlug)}`;
  const [def, setDef] = useState<PubForm | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });
  useEffect(() => { fetch(url).then(async (r) => (r.ok ? setDef(await r.json()) : setState({ kind: 'error', text: 'The form is not available right now.' }))).catch(() => setState({ kind: 'error', text: 'The form could not be loaded.' })); }, [url]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: 'sending' });
    const q = new URLSearchParams(window.location.search);
    const attribution = { ...Object.fromEntries(ATTR.map((k) => [k, q.get(k)]).filter(([, v]) => v)), ...(document.referrer ? { referrer: document.referrer.slice(0, 300) } : {}), landing_page: window.location.href.split('#')[0].slice(0, 300) };
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, ...attribution, _lp: lpSlug }) });
      const b = await r.json().catch(() => ({}));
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
      <input type="text" name="_hp" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }} onChange={(e) => setValues({ ...values, _hp: e.target.value })} />
      {def.privacy && (def.privacy.required || def.privacy.text) && (
        <label className="row small lp-consent"><input type="checkbox" required={def.privacy.required} checked={values._consent === true} onChange={(e) => setValues({ ...values, _consent: e.target.checked })} /> <span>I agree to {def.organization} using my details to contact me about this enquiry{def.privacy.url ? <>, as in the <a href={def.privacy.url} target="_blank" rel="noreferrer">privacy notice</a></> : ''}.{def.privacy.required && ' *'}</span></label>
      )}
      <button className="lp-btn lp-wide" disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending…' : def.submitLabel || 'Send'}</button>
    </form>
  );
}
