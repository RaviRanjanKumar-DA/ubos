'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { BlockList } from '@/components/marketing/BlockList';
import { api, ApiError } from '@/lib/api';

type Opt = { value: string; label: string };
type Block = { type: string; headline?: string; sub?: string; image?: string; button?: string; text?: string; items?: string[]; url?: string; alt?: string; quote?: string; author?: string; formSlug?: string; label?: string };
interface P { id: string; title: string; slug: string; blocks: Block[]; brandColor: string; seoTitle: string | null; seoDescription: string | null; customDomain: string | null; isPublished: boolean; views: number; submissions: number; url: string }
interface Opts { forms: Opt[]; blockTypes: Opt[]; urlBase: string }

/** Landing page editor: blocks, form, look, address, SEO, custom domain, publish. */
export default function LandingEditor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [p, setP] = useState<P | null>(null);
  const [o, setO] = useState<Opts | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<P>(`/api/v1/landing-pages/${id}`).then(setP).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), [id]);
  useEffect(() => { load(); api<Opts>('/api/v1/landing-pages/options').then(setO).catch(() => setO(null)); }, [load]);
  if (!p) return <>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;
  const NEW: Record<string, Block> = { hero: { type: 'hero', headline: 'Headline', sub: '', button: 'Enquire now' }, text: { type: 'text', text: 'Your text…' }, bullets: { type: 'bullets', items: ['Point one'] }, image: { type: 'image', url: 'https://', alt: '' }, testimonial: { type: 'testimonial', quote: '', author: '' }, form: { type: 'form', formSlug: o?.forms[0]?.value ?? '' }, button: { type: 'button', label: 'Call us', url: 'https://' } };
  const save = async (extra: Partial<P> = {}, text = 'Saved.') => {
    setBusy(true); setMsg(null);
    try { const n = await api<P>(`/api/v1/landing-pages/${id}`, { method: 'PATCH', body: { title: p.title, slug: p.slug, blocks: p.blocks, brandColor: p.brandColor, seoTitle: p.seoTitle || null, seoDescription: p.seoDescription || null, customDomain: p.customDomain || '', ...extra } }); setP(n); setMsg({ type: 'notice', text }); }
    catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setBusy(false);
  };
  return (
    <>
      <div className="page-head">
        <div><h1>{p.title} {p.isPublished ? <span className="badge ok">Live</span> : <span className="badge grey">Draft</span>}</h1><p className="muted small page-note"><Link href="/app/landing-pages">Landing pages</Link> · {p.views} views · {p.submissions} enquiries</p></div>
        <div className="row">
          {p.isPublished && <a className="btn outline" href={p.url} target="_blank" rel="noopener">Open page ↗</a>}
          <button className="btn ghost" disabled={busy} onClick={() => save()}>Save</button>
          {p.isPublished ? <button className="btn outline" disabled={busy} onClick={() => save({ isPublished: false }, 'Taken offline.')}>Unpublish</button> : <button className="btn" disabled={busy} onClick={() => save({ isPublished: true }, 'Published.')}>Publish</button>}
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="ec-edit">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Blocks</h2><div className="chips">{o?.blockTypes.map((t) => <button type="button" key={t.value} className="chip" onClick={() => setP({ ...p, blocks: [...p.blocks, { ...NEW[t.value] }] })}>+ {t.label}</button>)}</div></div>
          <BlockList blocks={p.blocks} onChange={(blocks) => setP({ ...p, blocks })} label={(b) => o?.blockTypes.find((t) => t.value === b.type)?.label ?? b.type} render={(b, set) => (
            <>
              {b.type === 'hero' && <><input className="input" aria-label="Headline" value={b.headline ?? ''} onChange={(e) => set({ ...b, headline: e.target.value })} maxLength={160} /><input className="input" aria-label="Sub-heading" placeholder="Sub-heading" value={b.sub ?? ''} onChange={(e) => set({ ...b, sub: e.target.value })} maxLength={400} /><div className="form-two"><input className="input" aria-label="Background picture link" placeholder="Picture link (https://…, optional)" value={b.image ?? ''} onChange={(e) => set({ ...b, image: e.target.value })} /><input className="input" aria-label="Button text (scrolls to the form)" placeholder="Button text" value={b.button ?? ''} onChange={(e) => set({ ...b, button: e.target.value })} maxLength={60} /></div></>}
              {b.type === 'text' && <textarea className="input" aria-label="Text" rows={4} value={b.text ?? ''} onChange={(e) => set({ ...b, text: e.target.value })} maxLength={5000} />}
              {b.type === 'bullets' && <textarea className="input" aria-label="Points, one per line" rows={4} value={(b.items ?? []).join('\n')} onChange={(e) => set({ ...b, items: e.target.value.split('\n') })} />}
              {b.type === 'image' && <div className="form-two"><input className="input" aria-label="Picture link" placeholder="https://" value={b.url ?? ''} onChange={(e) => set({ ...b, url: e.target.value })} /><input className="input" aria-label="Description" placeholder="Description" value={b.alt ?? ''} onChange={(e) => set({ ...b, alt: e.target.value })} maxLength={200} /></div>}
              {b.type === 'testimonial' && <><textarea className="input" aria-label="What the customer said" rows={2} value={b.quote ?? ''} onChange={(e) => set({ ...b, quote: e.target.value })} maxLength={600} /><input className="input" aria-label="Who said it" placeholder="Name, city" value={b.author ?? ''} onChange={(e) => set({ ...b, author: e.target.value })} maxLength={100} /></>}
              {b.type === 'form' && (o?.forms.length ? <select className="input" aria-label="Web form" value={b.formSlug ?? ''} onChange={(e) => set({ ...b, formSlug: e.target.value })}>{o.forms.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select> : <p className="small" style={{ color: 'var(--bad)' }}>Make a web form first (Integrations → Web forms).</p>)}
              {b.type === 'button' && <div className="form-two"><input className="input" aria-label="Button label" value={b.label ?? ''} onChange={(e) => set({ ...b, label: e.target.value })} maxLength={60} /><input className="input" aria-label="Button link" placeholder="https://" value={b.url ?? ''} onChange={(e) => set({ ...b, url: e.target.value })} /></div>}
            </>
          )} />
        </div>
        <div className="ec-side">
          <div className="card">
            <h2>Page</h2>
            <div className="field"><label htmlFor="lp-title">Title</label><input id="lp-title" className="input" value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} maxLength={120} /></div>
            <div className="field"><label htmlFor="lp-slug">Address</label><div className="lp-url"><span className="small muted">{o?.urlBase}</span><input id="lp-slug" className="input" value={p.slug} onChange={(e) => setP({ ...p, slug: e.target.value })} maxLength={60} /></div></div>
            <div className="field"><label htmlFor="lp-color">Colour</label><input id="lp-color" type="color" value={p.brandColor} onChange={(e) => setP({ ...p, brandColor: e.target.value })} /></div>
          </div>
          <div className="card">
            <h2>Search engines</h2>
            <div className="field"><label htmlFor="lp-st">Title shown in Google</label><input id="lp-st" className="input" value={p.seoTitle ?? ''} onChange={(e) => setP({ ...p, seoTitle: e.target.value })} maxLength={120} /></div>
            <div className="field"><label htmlFor="lp-sd">Description shown in Google</label><textarea id="lp-sd" className="input" rows={2} value={p.seoDescription ?? ''} onChange={(e) => setP({ ...p, seoDescription: e.target.value })} maxLength={300} /></div>
          </div>
          <div className="card">
            <h2>Your own domain</h2>
            <div className="field"><label htmlFor="lp-dom">Domain (optional)</label><input id="lp-dom" className="input" placeholder="offers.yourcompany.in" value={p.customDomain ?? ''} onChange={(e) => setP({ ...p, customDomain: e.target.value })} maxLength={200} /></div>
            <p className="small muted">In your domain’s DNS, add a CNAME record for this name pointing to the UBOS address. It starts working once UBOS is hosted online; until then use the address above.</p>
          </div>
          <button className="btn ghost" style={{ color: 'var(--bad)' }} onClick={async () => { if (await askConfirm('Archive this page? It goes offline; enquiries already received stay as leads.')) { await api(`/api/v1/landing-pages/${id}/archive`, { method: 'POST' }); router.push('/app/landing-pages'); } }}>Archive page</button>
        </div>
      </div>
    </>
  );
}
