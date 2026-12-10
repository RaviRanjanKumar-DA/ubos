'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { API_URL } from '@/lib/api';
import { AskForm, type HelpLine, type Privacy } from '@/components/support/HelpAsk';

interface Home { organization: string; lines: HelpLine[]; categories: string[]; articles: { id: string; title: string; category: string | null; lineId: string; excerpt: string }[]; privacy: Privacy }

/** Public help centre home: search, categories, articles and "Ask a question". No sign-in. */
function HelpHome() {
  const { org } = useParams<{ org: string }>();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [cat, setCat] = useState('');
  const [line, setLine] = useState('');
  const [data, setData] = useState<Home | null>(null);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(params.get('ask') === '1');
  const base = `${API_URL}/public/help/${encodeURIComponent(org)}`;

  const load = useCallback(() => {
    const s = new URLSearchParams();
    if (q.trim().length >= 2) s.set('q', q.trim());
    if (cat) s.set('category', cat);
    if (line) s.set('line', line);
    fetch(`${base}?${s}`).then(async (r) => { const b = await r.json().catch(() => ({})); if (r.ok) { setData(b); setErr(''); } else setErr(b.message ?? 'This help centre is not available.'); }).catch(() => setErr('The help centre could not be loaded.'));
  }, [base, q, cat, line]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  if (!data) return <div className="pub-wrap"><div className="help-page">{err ? <div className="error">{err}</div> : <p className="muted">Loading…</p>}</div></div>;
  const one = data.lines.length === 1 ? data.lines[0] : null;
  const canAsk = data.lines.some((l) => l.ticketForm);
  return (
    <div className="pub-wrap">
      <div className="help-page">
        <header className="help-head">
          <p className="small muted">{data.organization}</p>
          <h1>{one?.title || 'How can we help?'}</h1>
          {one?.intro && <p className="muted">{one.intro}</p>}
          <input className="input help-search" type="search" placeholder="Search for answers" aria-label="Search for answers" value={q} onChange={(e) => setQ(e.target.value)} />
        </header>
        {data.lines.length > 1 && (
          <div className="chips" role="group" aria-label="Topic">
            <button type="button" className={`chip ${!line ? 'on' : ''}`} onClick={() => setLine('')}>All</button>
            {data.lines.map((l) => <button type="button" key={l.id} className={`chip ${line === l.id ? 'on' : ''}`} onClick={() => setLine(l.id)}>{l.name}</button>)}
          </div>
        )}
        {data.categories.length > 0 && (
          <div className="chips" role="group" aria-label="Category">
            <button type="button" className={`chip ${!cat ? 'on' : ''}`} onClick={() => setCat('')}>All topics</button>
            {data.categories.map((c) => <button type="button" key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
          </div>
        )}
        {err && <div className="error">{err}</div>}
        <ul className="help-list">
          {data.articles.map((a) => (
            <li key={a.id} className="card">
              <Link href={`/help/${encodeURIComponent(org)}/a/${a.id}`}><b>{a.title}</b></Link>
              {a.category && <span className="badge grey">{a.category}</span>}
              <p className="small muted">{a.excerpt}{a.excerpt.length >= 200 ? '…' : ''}</p>
            </li>
          ))}
        </ul>
        {!data.articles.length && <p className="muted">No answers found{q ? ` for “${q}”` : ''}.</p>}
        {canAsk && (ask ? <AskForm base={base} org={data.organization} lines={data.lines} privacy={data.privacy} lineId={line || undefined} onClose={() => setAsk(false)} />
          : <div className="card help-ask-cta"><b>Didn’t find your answer?</b><button type="button" className="btn" onClick={() => setAsk(true)}>Ask a question</button></div>)}
      </div>
    </div>
  );
}

export default function HelpHomePage() {
  return <Suspense fallback={null}><HelpHome /></Suspense>;
}
