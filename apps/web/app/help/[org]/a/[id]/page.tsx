'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { API_URL } from '@/lib/api';
import { AskForm, type HelpLine, type Privacy } from '@/components/support/HelpAsk';

interface Article { organization: string; id: string; title: string; body: string; category: string | null; updatedAt: string; line?: HelpLine; related: { id: string; title: string }[] }

/** One public help article, with "Did this help?" and a way to ask a question about it. */
export default function HelpArticlePage() {
  const { org, id } = useParams<{ org: string; id: string }>();
  const base = `${API_URL}/public/help/${encodeURIComponent(org)}`;
  const [a, setA] = useState<Article | null>(null);
  const [err, setErr] = useState('');
  const [voted, setVoted] = useState<boolean | null>(null);
  const [ask, setAsk] = useState(false);
  const [privacy, setPrivacy] = useState<Privacy | null>(null);

  useEffect(() => {
    fetch(`${base}/articles/${encodeURIComponent(id)}`).then(async (r) => { const b = await r.json().catch(() => ({})); if (r.ok) { setA(b); document.title = b.title; } else setErr(b.message ?? 'Article not found'); }).catch(() => setErr('The article could not be loaded.'));
  }, [base, id]);
  const vote = async (helpful: boolean) => {
    setVoted(helpful);
    await fetch(`${base}/articles/${encodeURIComponent(id)}/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ helpful }) }).catch(() => undefined);
    if (!helpful && !privacy) fetch(base).then((r) => r.json()).then((b) => setPrivacy(b.privacy)).catch(() => undefined);
  };
  const openAsk = () => { setAsk(true); if (!privacy) fetch(base).then((r) => r.json()).then((b) => setPrivacy(b.privacy)).catch(() => setPrivacy({ required: false, text: null, url: null })); };

  return (
    <div className="pub-wrap">
      <div className="help-page">
        <p className="small"><Link href={`/help/${encodeURIComponent(org)}`}>← {a?.organization ?? 'Help centre'}</Link></p>
        {!a && (err ? <div className="error">{err}</div> : <p className="muted">Loading…</p>)}
        {a && (
          <article className="card help-article">
            <h1>{a.title}</h1>
            <p className="small muted">{a.category ? `${a.category} · ` : ''}Updated {new Date(a.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            <div className="help-body">{a.body}</div>
            <div className="help-vote">
              {voted === null ? <><span>Did this answer your question?</span><button type="button" className="btn sm outline" onClick={() => vote(true)}>Yes</button><button type="button" className="btn sm outline" onClick={() => vote(false)}>No</button></>
                : <span className="small muted">{voted ? 'Thanks, glad it helped.' : 'Thanks for telling us.'}</span>}
            </div>
          </article>
        )}
        {a && a.related.length > 0 && (
          <div className="card"><h2 className="form-head">Related answers</h2><ul className="help-related">{a.related.map((r) => <li key={r.id}><Link href={`/help/${encodeURIComponent(org)}/a/${r.id}`}>{r.title}</Link></li>)}</ul></div>
        )}
        {a?.line?.ticketForm && (ask || voted === false) && privacy
          ? <AskForm base={base} org={a.organization} lines={[a.line]} privacy={privacy} lineId={a.line.id} articleId={a.id} onClose={() => { setAsk(false); setVoted(null); }} />
          : a?.line?.ticketForm && <div className="card help-ask-cta"><b>Still need help?</b><button type="button" className="btn" onClick={openAsk}>Ask a question</button></div>}
      </div>
    </div>
  );
}
