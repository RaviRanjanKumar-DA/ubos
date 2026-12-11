'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ApiError, session } from '@/lib/api';

interface Req { kind?: 'mcp' | 'ext'; client: { name: string; site: string; verified: string | null }; organization: string; user: string; scopes: { value: string; label: string }[]; enabled: boolean; allowWrite: boolean }

/** An AI assistant (Claude, ChatGPT…) asks to act as the signed-in person. Nothing is shared until they approve. */
function Consent() {
  const params = useSearchParams();
  const id = params.get('request') ?? '';
  const org = params.get('org');
  const [req, setReq] = useState<Req | null>(null);
  const [err, setErr] = useState<{ text: string; signIn?: boolean } | null>(null);
  const [write, setWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const next = `/oauth/consent?request=${id}${org ? `&org=${org}` : ''}`;
  const loginUrl = `/login?next=${encodeURIComponent(next)}${org ? `&org=${encodeURIComponent(org)}` : ''}`;

  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) { setErr({ text: 'This link is not complete. Start connecting again from your assistant.' }); return; }
    if (!session.get()?.tenant || (org && session.get()?.tenant !== org)) { setErr({ text: org ? `Sign in to “${org}” to continue.` : 'Sign in to UBOS to continue.', signIn: true }); return; }
    api<Req>(`/api/v1/oauth/requests/${id}`, { noWorkspace: true })
      .then((r) => { setReq(r); setWrite(r.allowWrite && r.scopes.some((s) => s.value === 'ubos.write')); })
      .catch((e) => setErr(e instanceof ApiError && e.status === 401 ? { text: 'Sign in to UBOS to continue.', signIn: true } : { text: e instanceof ApiError ? e.message : 'Could not load this request.', signIn: e instanceof ApiError && e.code === 'WRONG_ORGANIZATION' }));
  }, [id, org]);

  const decide = async (approve: boolean) => {
    setBusy(true);
    try {
      const r = await api<{ redirect: string }>(`/api/v1/oauth/requests/${id}/${approve ? 'approve' : 'deny'}`, { method: 'POST', body: approve ? { scopes: write ? ['ubos.read', 'ubos.write'] : ['ubos.read'] } : {}, noWorkspace: true });
      window.location.href = r.redirect;
    } catch (e) { setErr({ text: e instanceof ApiError ? e.message : 'Failed' }); setBusy(false); }
  };

  return (
    <div className="pub-wrap">
      <div className="pub-form consent">
        <p className="small muted">UBOS</p>
        {!req && !err && <p className="muted">Loading…</p>}
        {err && <><div className="error">{err.text}</div>{err.signIn && <a className="btn" href={loginUrl}>Sign in</a>}</>}
        {req && !req.enabled && <div className="error">{req.kind === 'ext' ? <>Your administrator has switched off the browser extension for {req.organization}.</> : <>Your administrator has not allowed AI assistants for {req.organization}. Ask them to switch it on in UBOS → AI assistants.</>}</div>}
        {req && req.enabled && req.kind === 'ext' && (
          <>
            <h1 className="consent-h">Connect the <b>UBOS browser extension</b>?</h1>
            <p className="small muted">It will be sent back to <b>{req.client.site}</b> (your browser). Only continue if you just clicked Connect in the UBOS extension.</p>
            <ul className="consent-list">
              <li>✓ Look up people from LinkedIn, Gmail and WhatsApp Web among the leads <b>{req.user}</b> can see in <b>{req.organization}</b></li>
              <li>✓ Save leads, notes and follow-ups as you</li>
            </ul>
            <p className="small muted">It gets exactly your UBOS permissions, never more. You can sign it out at any time in UBOS → Browser extension. Changing your password signs it out too.</p>
            <div className="row">
              <button className="btn" disabled={busy} onClick={() => decide(true)}>Connect</button>
              <button className="btn ghost" disabled={busy} onClick={() => decide(false)}>Cancel</button>
            </div>
          </>
        )}
        {req && req.enabled && req.kind !== 'ext' && (
          <>
            <h1 className="consent-h">Allow <b>{req.client.name}</b> to use UBOS as you?</h1>
            <p className="small muted">It will be sent back to <b>{req.client.site}</b>{req.client.verified ? <> (identified by {req.client.verified})</> : null}. Only continue if you started this from that assistant.</p>
            <ul className="consent-list">
              <li>✓ Read leads, customers, tasks and tickets that <b>{req.user}</b> can see in <b>{req.organization}</b></li>
              {req.scopes.some((s) => s.value === 'ubos.write') && (req.allowWrite
                ? <li><label className="row"><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> <span>Also add leads, notes, follow-ups and tasks, and move leads between stages, as you</span></label></li>
                : <li className="muted">Changing data is switched off by your administrator.</li>)}
            </ul>
            <p className="small muted">It gets exactly your UBOS permissions, never more. You can end this connection at any time in UBOS → AI assistants. Changing your password ends it too.</p>
            <div className="row">
              <button className="btn" disabled={busy} onClick={() => decide(true)}>Allow</button>
              <button className="btn ghost" disabled={busy} onClick={() => decide(false)}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function ConsentPage() {
  return <Suspense fallback={null}><Consent /></Suspense>;
}
