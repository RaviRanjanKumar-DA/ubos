'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { BlockList } from '@/components/marketing/BlockList';
import { api, ApiError } from '@/lib/api';

type Opt = { value: string; label: string };
type Block = { type: string; headline?: string; sub?: string; image?: string; button?: string; text?: string; items?: string[]; url?: string; alt?: string; quote?: string; author?: string; formSlug?: string; label?: string };
interface Version { key: string; blocks: Block[]; weight: number }
interface P { id: string; title: string; slug: string; blocks: Block[]; brandColor: string; seoTitle: string | null; seoDescription: string | null; customDomain: string | null; isPublished: boolean; views: number; submissions: number; url: string;
  abVariants: Version[] | null; abWeightA: number; abActive: boolean; abWinner: string | null; heatmapOn: boolean }
interface Opts { forms: Opt[]; blockTypes: Opt[]; urlBase: string }

/** Landing page editor: blocks, form, look, address, SEO, custom domain, publish. */
export default function LandingEditor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [p, setP] = useState<P | null>(null);
  const [o, setO] = useState<Opts | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState('A');
  const load = useCallback(() => api<P>(`/api/v1/landing-pages/${id}`).then(setP).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), [id]);
  useEffect(() => { load(); api<Opts>('/api/v1/landing-pages/options').then(setO).catch(() => setO(null)); }, [load]);
  if (!p) return <>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;
  const NEW: Record<string, Block> = { hero: { type: 'hero', headline: 'Headline', sub: '', button: 'Enquire now' }, text: { type: 'text', text: 'Your text…' }, bullets: { type: 'bullets', items: ['Point one'] }, image: { type: 'image', url: 'https://', alt: '' }, testimonial: { type: 'testimonial', quote: '', author: '' }, form: { type: 'form', formSlug: o?.forms[0]?.value ?? '' }, button: { type: 'button', label: 'Call us', url: 'https://' } };
  const versions = p.abVariants ?? [];
  const vi = versions.findIndex((v) => v.key === editing);
  const shown = vi >= 0 ? versions[vi].blocks : p.blocks;
  const setShown = (blocks: Block[]) => (vi >= 0 ? setP({ ...p, abVariants: versions.map((v, j) => (j === vi ? { ...v, blocks } : v)) }) : setP({ ...p, blocks }));
  const locked = p.abActive && vi >= 0; // a running test's versions stay as they are
  const save = async (extra: Partial<P> = {}, text = 'Saved.') => {
    setBusy(true); setMsg(null);
    try {
      const ab = p.abActive ? {} : { abVariants: p.abVariants?.length ? p.abVariants : null, abWeightA: p.abWeightA };
      const n = await api<P>(`/api/v1/landing-pages/${id}`, { method: 'PATCH', body: { title: p.title, slug: p.slug, blocks: p.blocks, brandColor: p.brandColor, seoTitle: p.seoTitle || null, seoDescription: p.seoDescription || null, customDomain: p.customDomain || '', heatmapOn: p.heatmapOn, ...ab, ...extra } });
      setP(n); setMsg({ type: 'notice', text });
    } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setBusy(false);
  };
  const act = async (path: string, body: unknown, text: string) => {
    setBusy(true); setMsg(null);
    try { await api(`/api/v1/landing-pages/${id}/${path}`, { method: 'POST', body }); await load(); setEditing('A'); setMsg({ type: 'notice', text }); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setBusy(false);
  };
  return (
    <>
      <div className="page-head">
        <div><h1>{p.title} {p.isPublished ? <span className="badge ok">Live</span> : <span className="badge grey">Draft</span>}</h1><p className="muted small page-note"><Link href="/app/landing-pages">Landing pages</Link> · {p.views} views · {p.submissions} enquiries</p></div>
        <div className="row">
          <Link className="btn ghost" href={`/app/landing-pages/${id}/insights`}>Results & heatmap</Link>
          {p.isPublished && <a className="btn outline" href={p.url} target="_blank" rel="noopener">Open page ↗</a>}
          <button className="btn ghost" disabled={busy} onClick={() => save()}>Save</button>
          {p.isPublished ? <button className="btn outline" disabled={busy} onClick={() => save({ isPublished: false }, 'Taken offline.')}>Unpublish</button> : <button className="btn" disabled={busy} onClick={() => save({ isPublished: true }, 'Published.')}>Publish</button>}
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="ec-edit">
        <div className="card">
          {versions.length > 0 && <div className="chips mb-3">{['A', ...versions.map((v) => v.key)].map((k) => <button key={k} type="button" className={`chip ${editing === k ? 'on' : ''}`} onClick={() => setEditing(k)}>Version {k}</button>)}</div>}
          <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Blocks{versions.length > 0 && ` · version ${editing}`}</h2>{!locked && <div className="chips">{o?.blockTypes.map((t) => <button type="button" key={t.value} className="chip" onClick={() => setShown([...shown, { ...NEW[t.value] }])}>+ {t.label}</button>)}</div>}</div>
          {locked && <p className="small muted">The test is running, so this version cannot change. Stop the test to edit it.</p>}
          <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
          <BlockList blocks={shown} onChange={setShown} label={(b) => o?.blockTypes.find((t) => t.value === b.type)?.label ?? b.type} render={(b, set) => (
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
          </fieldset>
        </div>
        <div className="ec-side">
          <AbCard p={p} busy={busy} setP={setP} onEdit={setEditing}
            onStart={async () => { await save(); await act('ab/start', {}, 'Test started. Visitors are now split between the versions.'); }}
            onStop={async (w) => { if (await askConfirm(w === 'A' ? 'Stop the test and keep version A?' : `Stop the test and make version ${w} the page?`)) act('ab/stop', { winner: w }, w === 'A' ? 'Test stopped. Version A stays.' : `Version ${w} is now the page.`); }} />
          <div className="card">
            <h2>Page</h2>
            <div className="field"><label htmlFor="lp-title">Title</label><input id="lp-title" className="input" value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} maxLength={120} /></div>
            <div className="field"><label htmlFor="lp-slug">Address</label><div className="lp-url"><span className="small muted">{o?.urlBase}</span><input id="lp-slug" className="input" value={p.slug} onChange={(e) => setP({ ...p, slug: e.target.value })} maxLength={60} /></div></div>
            <div className="field"><label htmlFor="lp-color">Colour</label><input id="lp-color" type="color" value={p.brandColor} onChange={(e) => setP({ ...p, brandColor: e.target.value })} /></div>
            <label className="row small" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}><input type="checkbox" checked={p.heatmapOn} onChange={(e) => setP({ ...p, heatmapOn: e.target.checked })} /> Record clicks and scrolling for the heatmap (no personal details)</label>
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

/** A/B test of the page: versions with their share of visitors, start, and stop with a winner. */
function AbCard({ p, busy, setP, onEdit, onStart, onStop }: { p: P; busy: boolean; setP: (p: P) => void; onEdit: (k: string) => void; onStart: () => void; onStop: (winner: string) => void }) {
  const v = p.abVariants ?? [];
  const next = ['B', 'C', 'D'][v.length];
  const total = p.abWeightA + v.reduce((s, x) => s + x.weight, 0);
  const even = (n: number) => { const each = Math.floor(100 / n); return Array.from({ length: n }, (_, i) => (i === 0 ? 100 - each * (n - 1) : each)); };
  const add = () => { const w = even(v.length + 2); setP({ ...p, abWeightA: w[0], abVariants: [...v.map((x, i) => ({ ...x, weight: w[i + 1] })), { key: next, blocks: JSON.parse(JSON.stringify(p.blocks)), weight: w[v.length + 1] }] }); onEdit(next); };
  const remove = () => { const rest = v.slice(0, -1); const w = even(rest.length + 1); setP({ ...p, abWeightA: rest.length ? w[0] : 50, abVariants: rest.length ? rest.map((x, i) => ({ ...x, weight: w[i + 1] })) : null }); onEdit('A'); };
  return (
    <div className="card">
      <h2>A/B test {p.abActive && <span className="badge warn">Running</span>}</h2>
      {!v.length ? (
        <>
          <p className="small muted">Show visitors a second version (another headline, picture or form) and see which brings more enquiries.</p>
          <button type="button" className="btn sm outline" onClick={add}>Add version B</button>
          {p.abWinner && <p className="small muted">Last test: version {p.abWinner} won.</p>}
        </>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>Share of visitors for each version.</p>
          {[['A', p.abWeightA] as const, ...v.map((x) => [x.key, x.weight] as const)].map(([k, w], i) => (
            <div key={k} className="row small" style={{ marginBottom: 6 }}>
              <span style={{ width: 70 }}>Version {k}</span>
              <input className="input" type="number" min={0} max={100} style={{ width: 80 }} aria-label={`Share for version ${k} (%)`} value={w} disabled={p.abActive}
                onChange={(e) => { const n = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))); if (i === 0) setP({ ...p, abWeightA: n }); else setP({ ...p, abVariants: v.map((x, j) => (j === i - 1 ? { ...x, weight: n } : x)) }); }} />
              <span>%</span>
              {p.abActive && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => onStop(k)}>{k === 'A' ? 'Keep A' : `Use ${k}`}</button>}
            </div>
          ))}
          {total !== 100 && <p className="small" style={{ color: 'var(--bad)' }}>The shares add up to {total}%; they must add up to 100%.</p>}
          {!p.abActive && (
            <div className="row">
              {v.length < 3 && <button type="button" className="btn sm ghost" onClick={add}>+ Version {next}</button>}
              <button type="button" className="btn sm ghost" onClick={remove}>Remove {v[v.length - 1].key}</button>
              <button type="button" className="btn sm" disabled={busy || total !== 100 || !p.isPublished} title={p.isPublished ? undefined : 'Publish the page first'} onClick={onStart}>Start test</button>
            </div>
          )}
          {p.abActive && <p className="small muted">Results so far are under Results & heatmap. Choosing a version ends the test.</p>}
        </>
      )}
    </div>
  );
}
