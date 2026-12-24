'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { inr } from '@/lib/money';
import { partnerApi, PartnerError, partnerToken } from '@/lib/partner';
import { ShareLinks, type Sharing } from '@/components/partners/ShareLinks';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';

interface Me { organization: string; name: string; code: string; kind: string; contactName: string | null; email: string | null; commissionPct: number; commissionFlatPaise: number; workspaces: { id: string; name: string }[]; leads: number; commission: { pendingPaise: number; approvedPaise: number; paidPaise: number } }
interface Lead { id: string; name: string; mobile: string | null; city: string | null; workspace: string; state: string; stage: string | null; createdAt: string; commission: { amountPaise: number; status: string } | null }
interface Commission { id: string; lead: string; basePaise: number; pct: number; flatPaise: number; amountPaise: number; status: string; paidAt: string | null; paidRef: string | null; createdAt: string }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const STATE: Record<string, string> = { 'In progress': 'grey', Won: 'ok', Closed: 'bad' };
const COMM: Record<string, [string, string]> = { pending: ['Waiting for approval', 'warn'], approved: ['Approved', 'ok'], paid: ['Paid', 'ok'], cancelled: ['Cancelled', 'grey'] };

export default function PartnerRoute() {
  return <Suspense fallback={null}><PartnerPortal /></Suspense>;
}

/** The partner and dealer portal (6.3): sign in with an email code, register leads, follow them, see commissions. */
function PartnerPortal() {
  const { org } = useParams<{ org: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const [orgName, setOrgName] = useState<string | null>(null);
  const [gone, setGone] = useState('');
  const [me, setMe] = useState<Me | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    partnerApi<{ organization: string }>(org, '').then((b) => { setOrgName(b.organization); document.title = `${b.organization} · Partner portal`; }).catch((e) => setGone(e instanceof PartnerError && e.status === 404 ? 'This partner portal is not available.' : e.message));
  }, [org]);
  const loadMe = useCallback(() => partnerApi<Me>(org, '/me').then((m) => { setMe(m); setSignedIn(true); }).catch(() => { setMe(null); setSignedIn(false); }), [org]);
  useEffect(() => {
    if (!orgName) return;
    const link = params.get('login');
    if (link) {
      partnerApi<{ token: string }>(org, '/verify', { method: 'POST', body: { token: link } }).then((r) => partnerToken.set(org, r.token)).catch(() => undefined)
        .finally(() => { router.replace(`/partner/${org}`); loadMe(); });
    } else if (partnerToken.get(org)) loadMe();
    else setSignedIn(false);
  }, [orgName, org, params, router, loadMe]);

  if (gone) return <div className="portal-shell"><div className="portal-card portal-center"><h1>Not available</h1><p className="muted">{gone}</p></div></div>;
  if (!orgName || signedIn === null) return <div className="portal-shell"><div className="portal-center muted">Loading…</div></div>;
  return (
    <div className="portal-shell">
      <header className="portal-top">
        <div className="portal-brand"><span className="portal-mark" aria-hidden>{orgName.charAt(0)}</span><div><b>Partner portal</b><div className="small muted">{orgName}</div></div></div>
        {me && <div className="portal-who"><span className="small">{me.name} · {me.code}</span><button className="btn sm ghost" onClick={async () => { await partnerApi(org, '/logout', { method: 'POST' }).catch(() => undefined); partnerToken.clear(org); setMe(null); setSignedIn(false); }}>Sign out</button></div>}
      </header>
      <main className="portal-main">{!me ? <SignIn org={org} onDone={loadMe} /> : <Home org={org} me={me} reload={loadMe} />}</main>
      <footer className="portal-foot small muted"><span>Powered by UBOS</span></footer>
    </div>
  );
}

function SignIn({ org, onDone }: { org: string; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const human = useHumanCheck();
  const [challenge, setChallenge] = useState<{ id: string; minutes: number } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e?: React.FormEvent) => {
    e?.preventDefault(); setBusy(true); setErr('');
    try { const r = await partnerApi<{ challenge: string; minutes: number }>(org, '/login', { method: 'POST', body: { email, ...human.fields() } }); setChallenge({ id: r.challenge, minutes: r.minutes }); setCode(''); }
    catch (x) { human.reset(); setErr(x instanceof Error ? x.message : 'Failed'); }
    setBusy(false);
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await partnerApi<{ token: string }>(org, '/verify', { method: 'POST', body: { challenge: challenge!.id, code } }); partnerToken.set(org, r.token); onDone(); }
    catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="portal-card portal-signin">
      <h1>Partner sign in</h1>
      <p className="muted">Register new leads, follow their progress and see your commissions.</p>
      {err && <div className="error">{err}</div>}
      {!challenge ? (
        <form onSubmit={send}>
          <div className="field">
            <label htmlFor="pp-email">Email address</label>
            <input id="pp-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" placeholder="you@yourfirm.com" autoFocus />
            <span className="small muted">The one the team has for you. We send a one-time code — no password needed.</span>
          </div>
          <HumanCheck check={human} />
          <button className="btn portal-wide" disabled={busy || !email.includes('@')}>{busy ? 'Sending…' : 'Send code'}</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p className="small">If <b>{email}</b> belongs to a partner, a 6-digit code is on its way. It works for {challenge.minutes} minutes.</p>
          <div className="field">
            <label htmlFor="pp-code">Code</label>
            <input id="pp-code" className="input portal-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" autoFocus />
          </div>
          <button className="btn portal-wide" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <button type="button" className="btn sm ghost" onClick={() => { setChallenge(null); setErr(''); }}>Use another email</button>
            <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setChallenge(null); setErr(''); }}>Send a new code</button>
          </div>
        </form>
      )}
    </div>
  );
}

function Home({ org, me, reload }: { org: string; me: Me; reload: () => void }) {
  const [tab, setTab] = useState<'leads' | 'commissions' | 'links'>('leads');
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const loadSharing = useCallback(() => partnerApi<Sharing>(org, '/sharing').then(setSharing).catch(() => setSharing(null)), [org]);
  useEffect(() => { loadSharing(); }, [loadSharing]);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [comms, setComms] = useState<Commission[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const loadLeads = useCallback(() => partnerApi<Lead[]>(org, '/leads').then(setLeads).catch(() => setLeads([])), [org]);
  useEffect(() => { loadLeads(); partnerApi<Commission[]>(org, '/commissions').then(setComms).catch(() => setComms([])); }, [loadLeads, org]);
  const rate = [me.commissionPct ? `${me.commissionPct}% of the deal` : '', me.commissionFlatPaise ? `${inr(me.commissionFlatPaise)} per won lead` : ''].filter(Boolean).join(' + ') || 'as agreed with the team';
  return (
    <>
      <h1 className="portal-hello">Hello, {(me.contactName || me.name).split(' ')[0]}</h1>
      <p className="muted small">{me.kind} · your commission: {rate}</p>
      {notice && <div className="notice">{notice}</div>}
      <div className="portal-tiles">
        <div className="portal-tile"><span className="small muted">Leads you brought</span><b>{me.leads}</b></div>
        <div className="portal-tile"><span className="small muted">Waiting for approval</span><b>{inr(me.commission.pendingPaise)}</b></div>
        <div className="portal-tile"><span className="small muted">Approved, to be paid</span><b>{inr(me.commission.approvedPaise)}</b></div>
        <div className="portal-tile"><span className="small muted">Paid to you</span><b>{inr(me.commission.paidPaise)}</b></div>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', margin: '14px 0 8px', flexWrap: 'wrap' }}>
        <div className="chips">
          <button className={`chip ${tab === 'leads' ? 'on' : ''}`} onClick={() => setTab('leads')}>My leads</button>
          <button className={`chip ${tab === 'commissions' ? 'on' : ''}`} onClick={() => setTab('commissions')}>Commissions</button>
          {sharing?.on && <button className={`chip ${tab === 'links' ? 'on' : ''}`} onClick={() => setTab('links')}>My links</button>}
        </div>
        <button className="btn" onClick={() => setAdding(true)} disabled={!me.workspaces.length}>+ Register a lead</button>
      </div>
      {tab === 'links' && sharing?.on ? <div className="portal-card"><ShareLinks sharing={sharing} onPayTo={(payTo) => partnerApi(org, '/pay-to', { method: 'PUT', body: { payTo } }).then(loadSharing)} /></div> : tab === 'leads' ? (
        !leads ? <div className="portal-card muted">Loading…</div> : !leads.length ? <div className="portal-card muted">No leads yet. Register your first one.</div> : (
          <div className="portal-card table-wrap">
            <table className="table">
              <thead><tr><th>Customer</th><th>For</th><th>Registered</th><th>Progress</th><th>Commission</th></tr></thead>
              <tbody>{leads.map((l) => (
                <tr key={l.id}>
                  <td><b>{l.name}</b><div className="small muted">{[l.mobile, l.city].filter(Boolean).join(' · ')}</div></td>
                  <td className="small">{l.workspace}</td>
                  <td className="small">{day(l.createdAt)}</td>
                  <td><span className={`badge ${STATE[l.state] ?? 'grey'}`}>{l.state}</span>{l.stage && l.state === 'In progress' && <div className="small muted">{l.stage}</div>}</td>
                  <td className="small">{l.commission ? <>{inr(l.commission.amountPaise)} <span className={`badge ${COMM[l.commission.status]?.[1] ?? 'grey'}`}>{COMM[l.commission.status]?.[0] ?? l.commission.status}</span></> : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )
      ) : (
        !comms ? <div className="portal-card muted">Loading…</div> : !comms.length ? <div className="portal-card muted">No commissions yet. They appear when a lead you brought is won.</div> : (
          <div className="portal-card table-wrap">
            <table className="table">
              <thead><tr><th>Customer</th><th>Deal value</th><th>Commission</th><th>Status</th></tr></thead>
              <tbody>{comms.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.lead}</b><div className="small muted">{day(c.createdAt)}</div></td>
                  <td className="small">{inr(c.basePaise)}</td>
                  <td><b>{inr(c.amountPaise)}</b><div className="small muted">{[c.pct ? `${c.pct}%` : '', c.flatPaise ? `+ ${inr(c.flatPaise)}` : ''].filter(Boolean).join(' ')}</div></td>
                  <td><span className={`badge ${COMM[c.status]?.[1] ?? 'grey'}`}>{COMM[c.status]?.[0] ?? c.status}</span>{c.paidAt && <div className="small muted">{day(c.paidAt)}{c.paidRef ? ` · ${c.paidRef}` : ''}</div>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )
      )}
      {adding && <Register org={org} me={me} onClose={() => setAdding(false)} onDone={(n) => { setAdding(false); setNotice(`${n} is registered. The team will contact them; you can follow the progress here.`); loadLeads(); reload(); }} />}
    </>
  );
}

function Register({ org, me, onClose, onDone }: { org: string; me: Me; onClose: () => void; onDone: (name: string) => void }) {
  const [f, setF] = useState({ name: '', mobile: '', email: '', city: '', note: '', workspaceId: me.workspaces[0]?.id ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await partnerApi(org, '/leads', { method: 'POST', body: { ...f, email: f.email || undefined, city: f.city || undefined, note: f.note || undefined } }); onDone(f.name); }
    catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>Register a lead</h2>
        {err && <div className="error">{err}</div>}
        {me.workspaces.length > 1 && <div className="field"><label htmlFor="pl-ws">For</label><select id="pl-ws" className="input" value={f.workspaceId} onChange={set('workspaceId')}>{me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>}
        <div className="field"><label htmlFor="pl-name">Customer name</label><input id="pl-name" className="input" value={f.name} onChange={set('name')} required minLength={2} maxLength={120} autoFocus /></div>
        <div className="field"><label htmlFor="pl-mob">Mobile</label><input id="pl-mob" className="input" type="tel" value={f.mobile} onChange={set('mobile')} required placeholder="98765 43210" /></div>
        <div className="field"><label htmlFor="pl-em">Email (optional)</label><input id="pl-em" className="input" type="email" value={f.email} onChange={set('email')} /></div>
        <div className="field"><label htmlFor="pl-city">City (optional)</label><input id="pl-city" className="input" value={f.city} onChange={set('city')} maxLength={80} /></div>
        <div className="field"><label htmlFor="pl-note">What do they need? (optional)</label><textarea id="pl-note" className="input" style={{ height: 70, paddingTop: 8 }} value={f.note} onChange={set('note')} maxLength={2000} /></div>
        <p className="small muted">If the team is already talking to this customer for this, we will tell you right away.</p>
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Register'}</button>
        </div>
      </form>
    </div>
  );
}
