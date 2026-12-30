'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { API_URL } from '@/lib/api';
import { inr } from '@/lib/money';
import { portalApi, PortalError, portalToken } from '@/lib/portal';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { PortalContracts } from '@/components/portal/PortalContracts';
import { PortalPoints } from '@/components/portal/PortalPoints';
import { PortalAffiliate, type AffiliateState } from '@/components/portal/PortalAffiliate';
import { PortalStoreOrders, type PortalStoreOrder } from '@/components/portal/PortalStoreOrders';
import { PortalBatches } from '@/components/portal/PortalBatches';
import { PortalMemberships } from '@/components/portal/PortalMemberships';
import { PortalCertificates } from '@/components/portal/PortalCertificates';
import { PortalCourses, type StudentCourse } from '@/components/portal/PortalCourses';
import { PortalCommunity, type CommunityRow } from '@/components/portal/PortalCommunity';
import { PortalTests, type StudentTest } from '@/components/portal/PortalTests';
import { PortalAppCard, usePortalNews } from '@/components/portal/PortalAppCard';
import { PortalNews } from '@/components/portal/PortalNews';
import { switchOffHere } from '@/lib/portal-app';
import { PortalVideos } from '@/components/portal/PortalVideos';

interface Branding { organization: string; title: string; welcome: string | null; brandColor: string; hasLogo: boolean; supportEmail: string | null; supportPhone: string | null; smsCodes: boolean; app: boolean; show: { invoices: boolean; tickets: boolean; access: boolean; documents: boolean } }
interface Me { name: string; code: string; email: string | null; mobile: string | null; workspaces: { id: string; name: string }[]; summary: { duePaise: number; openTickets: number; activeAccess: number; documents: number } }
interface Invoice { id: string; number: string; status: string; issuedAt: string; dueAt: string | null; totalPaise: number; paidPaise: number; duePaise: number; partPaise: number | null; creditNotes: { id: string; kind: string; number: string; issuedAt: string; totalPaise: number }[] }
interface Receipt { id: string; receiptNumber: string; amountPaise: number; mode: string; receivedAt: string; isVoided: boolean; invoiceNumber: string | null }
interface Ticket { id: string; number: number; subject: string; status: string; createdAt: string; updatedAt: string }
interface TicketDetail { id: string; number: number; subject: string; description: string | null; status: string; createdAt: string; messages: { id: string; fromCustomer: boolean; body: string; createdAt: string }[] }
interface Access { id: string; name: string; category: string | null; startsAt: string; expiresAt: string | null; state: string; daysLeft: number | null; licenceKey: string | null }
interface Doc { id: string; name: string; contentType: string; size: number; createdAt: string }
type Tab = 'invoices' | 'receipts' | 'tickets' | 'access' | 'courses' | 'videos' | 'earn' | 'documents' | 'tests' | 'community' | 'orders' | 'news';

const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const TICKET: Record<string, [string, string]> = { open: ['We are on it', 'grey'], pending: ['Waiting for your reply', 'warn'], resolved: ['Resolved', 'ok'], closed: ['Closed', 'grey'] };
const ACCESS: Record<string, [string, string]> = { active: ['Active', 'ok'], upcoming: ['Starts soon', 'warn'], expired: ['Expired', 'bad'], revoked: ['Ended', 'grey'] };

export default function PortalRoute() {
  return <Suspense fallback={null}><Portal /></Suspense>;
}

/** The customer portal: sign in with a one-time code, then invoices, receipts, tickets, access and documents. */
function Portal() {
  const { org } = useParams<{ org: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const [brand, setBrand] = useState<Branding | null>(null);
  const [gone, setGone] = useState('');
  const [me, setMe] = useState<Me | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    portalApi<Branding>(org, '').then((b) => { setBrand(b); document.title = b.title; }).catch((e) => setGone(e instanceof PortalError && e.status === 404 ? 'This customer portal is not available.' : e.message));
  }, [org]);

  const loadMe = useCallback(() => portalApi<Me>(org, '/me').then((m) => { setMe(m); setSignedIn(true); }).catch(() => { setMe(null); setSignedIn(false); }), [org]);

  useEffect(() => {
    if (!brand) return;
    const link = params.get('login');
    if (link) {
      // Magic link: sign in, then drop the token from the address bar.
      portalApi<{ token: string }>(org, '/verify', { method: 'POST', body: { token: link } })
        .then((r) => portalToken.set(org, r.token)).catch(() => undefined)
        .finally(() => { router.replace(`/portal/${org}`); loadMe(); });
    } else if (portalToken.get(org)) loadMe();
    else setSignedIn(false);
  }, [brand, org, params, router, loadMe]);

  if (gone) return <div className="portal-shell"><div className="portal-card portal-center"><h1>Not available</h1><p className="muted">{gone}</p></div></div>;
  if (!brand || signedIn === null) return <div className="portal-shell"><div className="portal-center muted">Loading…</div></div>;
  const style = { '--brand': brand.brandColor, '--brand-50': `${brand.brandColor}14` } as React.CSSProperties;
  const logo = brand.hasLogo ? `${API_URL}/portal/v1/${encodeURIComponent(org)}/logo` : null;

  return (
    <div className="portal-shell" style={style}>
      <header className="portal-top">
        <div className="portal-brand">
          {logo && !logoFailed ? <img decoding="async" src={logo} alt={brand.organization} className="portal-logo" onError={() => setLogoFailed(true)} /> : <span className="portal-mark" aria-hidden>{brand.organization.charAt(0)}</span>}
          <div><b>{brand.title}</b><div className="small muted">{brand.organization}</div></div>
        </div>
        {me && <div className="portal-who"><span className="small">{me.name}</span><button className="btn sm ghost" onClick={async () => { await switchOffHere(org, false); await portalApi(org, '/logout', { method: 'POST' }).catch(() => undefined); portalToken.clear(org); setMe(null); setSignedIn(false); }}>Sign out</button></div>}
      </header>
      <main className="portal-main">
        {!me ? <SignIn org={org} brand={brand} onDone={loadMe} /> : <Home org={org} brand={brand} me={me} reload={loadMe} />}
      </main>
      <footer className="portal-foot small muted">
        {brand.supportEmail && <a href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>}
        {brand.supportPhone && <a href={`tel:${brand.supportPhone}`}>{brand.supportPhone}</a>}
        <span>Powered by UBOS</span>
      </footer>
    </div>
  );
}

function SignIn({ org, brand, onDone }: { org: string; brand: Branding; onDone: () => void }) {
  const [identifier, setIdentifier] = useState('');
  const human = useHumanCheck();
  const [challenge, setChallenge] = useState<{ id: string; minutes: number } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e?: React.FormEvent) => {
    e?.preventDefault(); setBusy(true); setErr('');
    try { const r = await portalApi<{ challenge: string; minutes: number }>(org, '/login', { method: 'POST', body: { identifier, ...human.fields() } }); setChallenge({ id: r.challenge, minutes: r.minutes }); setCode(''); }
    catch (x) { human.reset(); setErr(x instanceof Error ? x.message : 'Failed'); }
    setBusy(false);
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await portalApi<{ token: string }>(org, '/verify', { method: 'POST', body: { challenge: challenge!.id, code } }); portalToken.set(org, r.token); onDone(); }
    catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="portal-card portal-signin">
      <h1>Sign in</h1>
      <p className="muted">{brand.welcome ?? `See your invoices, receipts${brand.show.tickets ? ', support tickets' : ''}${brand.show.access ? ', course and software access' : ''} and documents.`}</p>
      {err && <div className="error">{err}</div>}
      {!challenge ? (
        <form onSubmit={send}>
          <div className="field">
            <label htmlFor="p-id">{brand.smsCodes ? 'Email or mobile number' : 'Email address'}</label>
            <input id="p-id" className="input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required autoComplete="username" inputMode={brand.smsCodes ? 'text' : 'email'} placeholder={brand.smsCodes ? 'you@example.com or 98765 43210' : 'you@example.com'} autoFocus />
            <span className="small muted">Use the one you gave us. We send a one-time code — no password needed.</span>
          </div>
          <HumanCheck check={human} />
          <button className="btn portal-wide" disabled={busy || identifier.trim().length < 3}>{busy ? 'Sending…' : 'Send code'}</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p className="small">If <b>{identifier}</b> is on our records, a 6-digit code is on its way{brand.smsCodes ? ' (by SMS to a mobile number, otherwise to the email we have)' : ' to the email we have for you'}. It works for {challenge.minutes} minutes. You can also open the link in the email.</p>
          <div className="field">
            <label htmlFor="p-code">Code</label>
            <input id="p-code" className="input portal-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" autoFocus />
          </div>
          <button className="btn portal-wide" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <button type="button" className="btn sm ghost" onClick={() => { setChallenge(null); setErr(''); }}>Use another email / number</button>
            <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setChallenge(null); setErr(''); }}>Send a new code</button>
          </div>
        </form>
      )}
    </div>
  );
}

function Home({ org, brand, me, reload }: { org: string; brand: Branding; me: Me; reload: () => void }) {
  const tabs = ([['invoices', 'Invoices', brand.show.invoices], ['receipts', 'Receipts', brand.show.invoices], ['tickets', 'Support', brand.show.tickets], ['access', 'My access', brand.show.access], ['videos', 'Class videos', brand.show.access], ['documents', 'Documents', brand.show.documents]] as [Tab, string, boolean][]).filter((t) => t[2]);
  const [tab, setTab] = useState<Tab>(tabs[0]?.[0] ?? 'invoices');
  // A notification, or a link in an email, names the part it is about.
  useEffect(() => { const want = new URLSearchParams(window.location.search).get('tab'); if (tabs.some(([k]) => k === want)) setTab(want as Tab); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The portal as an app (8.35): what is new.
  const news = usePortalNews(org, brand.app);
  useEffect(() => { if (news.length && new URLSearchParams(window.location.search).get('tab') === 'news') setTab('news'); }, [news.length]);
  const [aff, setAff] = useState<AffiliateState | null>(null);
  const loadAff = useCallback(() => portalApi<AffiliateState>(org, '/affiliate').then(setAff).catch(() => setAff(null)), [org]);
  useEffect(() => { loadAff(); }, [loadAff]);
  if (aff && aff.status !== 'off') tabs.push(['earn', 'Earn with us', true]);
  // Built courses (8.11) get their own tab, first in the row so that phones show it.
  const [courses, setCourses] = useState<StudentCourse[]>([]);
  const loadCourses = useCallback(() => (brand.show.access ? portalApi<StudentCourse[]>(org, '/courses').then(setCourses).catch(() => setCourses([])) : Promise.resolve()), [org, brand.show.access]);
  useEffect(() => { loadCourses().then(() => { if (new URLSearchParams(window.location.search).get('tab') === 'courses') setTab('courses'); }); }, [loadCourses]);
  if (courses.length) tabs.unshift(['courses', 'My courses', true]);
  // Tests and assignments (8.12) get their own tab when there are any.
  const [tests, setTests] = useState<StudentTest[]>([]);
  const loadTests = useCallback(() => (brand.show.access ? portalApi<StudentTest[]>(org, '/tests').then(setTests).catch(() => setTests([])) : Promise.resolve()), [org, brand.show.access]);
  useEffect(() => { loadTests().then(() => { if (new URLSearchParams(window.location.search).get('tab') === 'tests') setTab('tests'); }); }, [loadTests]);
  if (tests.length) tabs.unshift(['tests', 'Tests', true]);
  // Communities (8.31) this customer may enter.
  const [rooms, setRooms] = useState<CommunityRow[]>([]);
  useEffect(() => { portalApi<CommunityRow[]>(org, '/community').then((r) => { setRooms(r); if (r.length && new URLSearchParams(window.location.search).get('tab') === 'community') setTab('community'); }).catch(() => undefined); }, [org]);
  if (rooms.length) tabs.unshift(['community', 'Community', true]);
  // Orders in the online store (8.33).
  const [bought, setBought] = useState<PortalStoreOrder[]>([]);
  useEffect(() => { portalApi<PortalStoreOrder[]>(org, '/store-orders').then(setBought).catch(() => undefined); }, [org]);
  if (bought.length) tabs.unshift(['orders', 'My orders', true]);
  if (news.length) tabs.unshift(['news', 'News', true]);
  const s = me.summary;
  return (
    <>
      <h1 className="portal-hello">Hello, {me.name.split(' ')[0]}</h1>
      {brand.app && <PortalAppCard org={org} />}
      <div className="portal-tiles">
        {brand.show.invoices && <button className="portal-tile" onClick={() => setTab('invoices')}><span className="small muted">To pay</span><b className={s.duePaise ? 'portal-due' : ''}>{inr(s.duePaise)}</b></button>}
        {brand.show.tickets && <button className="portal-tile" onClick={() => setTab('tickets')}><span className="small muted">Open tickets</span><b>{s.openTickets}</b></button>}
        {brand.show.access && <button className="portal-tile" onClick={() => setTab('access')}><span className="small muted">Active access</span><b>{s.activeAccess}</b></button>}
        {brand.show.documents && <button className="portal-tile" onClick={() => setTab('documents')}><span className="small muted">Documents</span><b>{s.documents}</b></button>}
      </div>
      <div className="portal-tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`portal-tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="portal-card">
        {tab === 'invoices' && <><PortalPoints org={org} /><PortalMemberships org={org} /><Invoices org={org} onPaid={reload} /></>}
        {tab === 'receipts' && <Receipts org={org} />}
        {tab === 'tickets' && <Tickets org={org} me={me} onChange={reload} />}
        {tab === 'access' && <>{!brand.show.invoices && <PortalMemberships org={org} />}<PortalBatches org={org} /><PortalCertificates org={org} /><AccessList org={org} /></>}
        {tab === 'courses' && <PortalCourses org={org} courses={courses} reload={loadCourses} />}
        {tab === 'tests' && <PortalTests org={org} tests={tests} reload={loadTests} />}
        {tab === 'news' && <PortalNews rows={news} open={(k) => { if (tabs.some(([x]) => x === k)) setTab(k as Tab); }} />}
        {tab === 'orders' && <PortalStoreOrders rows={bought} />}
        {tab === 'community' && <PortalCommunity org={org} rooms={rooms} />}
        {tab === 'videos' && <PortalVideos org={org} />}
        {tab === 'earn' && aff && <PortalAffiliate org={org} state={aff} reload={loadAff} />}
        {tab === 'documents' && <><PortalContracts org={org} /><Docs org={org} /></>}
      </div>
    </>
  );
}

function useList<T>(org: string, path: string) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => portalApi<T[]>(org, path).then(setRows).catch((e) => { setRows([]); setErr(e.message); }), [org, path]);
  useEffect(() => { load(); }, [load]);
  return { rows, err, load };
}

function Invoices({ org }: { org: string; onPaid: () => void }) {
  const { rows, err } = useList<Invoice>(org, '/invoices');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const pay = async (i: Invoice, part = false) => {
    setBusy(i.id); setMsg('');
    try { const r = await portalApi<{ url: string }>(org, `/invoices/${i.id}/pay`, { method: 'POST', body: { part } }); window.location.href = r.url; }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Failed'); setBusy(''); }
  };
  if (!rows) return <div className="muted">Loading…</div>;
  return (
    <>
      {(err || msg) && <div className="error">{err || msg}</div>}
      {!rows.length ? <div className="portal-empty">No invoices yet.</div> : (
        <ul className="portal-list">
          {rows.map((i) => (
            <li key={i.id}>
              <div className="portal-li-main">
                <b>{i.number}</b>
                <span className="small muted">{day(i.issuedAt)}{i.dueAt && i.duePaise ? ` · due ${day(i.dueAt)}` : ''}</span>
                {i.creditNotes.map((n) => <a key={n.id} className="small" href={`/print/credit-note/${n.id}?portal=${encodeURIComponent(org)}`} target="_blank" rel="noopener">{n.kind === 'debit' ? 'Debit note' : 'Credit note'} {n.number}: {inr(n.totalPaise)}</a>)}
              </div>
              <div className="portal-li-amt">
                <b>{inr(i.totalPaise)}</b>
                {i.status === 'cancelled' ? <span className="badge grey">Cancelled</span> : i.duePaise ? <span className="badge warn">{inr(i.duePaise)} due</span> : <span className="badge ok">{i.paidPaise ? 'Paid' : 'Nothing due'}</span>}
              </div>
              <div className="portal-li-act">
                <a className="btn sm outline" href={`/print/invoice/${i.id}?portal=${encodeURIComponent(org)}`} target="_blank" rel="noopener">View</a>
                {i.partPaise && <button className="btn sm" disabled={busy === i.id} onClick={() => pay(i, true)}>{busy === i.id ? 'Opening…' : `Pay ${inr(i.partPaise)}`}</button>}
                {i.duePaise > 0 && <button className={`btn sm ${i.partPaise ? 'outline' : ''}`} disabled={busy === i.id} onClick={() => pay(i)}>{busy === i.id ? 'Opening…' : i.partPaise ? 'Pay all' : 'Pay now'}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Receipts({ org }: { org: string }) {
  const { rows, err } = useList<Receipt>(org, '/receipts');
  if (!rows) return <div className="muted">Loading…</div>;
  return (
    <>
      {err && <div className="error">{err}</div>}
      {!rows.length ? <div className="portal-empty">No receipts yet.</div> : (
        <ul className="portal-list">
          {rows.map((r) => (
            <li key={r.id}>
              <div className="portal-li-main"><b>{r.receiptNumber}</b><span className="small muted">{day(r.receivedAt)}{r.invoiceNumber ? ` · for ${r.invoiceNumber}` : ''} · {r.mode.toUpperCase()}</span></div>
              <div className="portal-li-amt"><b>{inr(r.amountPaise)}</b>{r.isVoided && <span className="badge grey">Cancelled</span>}</div>
              <div className="portal-li-act"><a className="btn sm outline" href={`/print/receipt/${r.id}?portal=${encodeURIComponent(org)}`} target="_blank" rel="noopener">View</a></div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Tickets({ org, me, onChange }: { org: string; me: Me; onChange: () => void }) {
  const { rows, err, load } = useList<Ticket>(org, '/tickets');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  if (open) return <TicketView org={org} id={open} onBack={() => { setOpen(null); load(); onChange(); }} />;
  if (creating) return <NewTicket org={org} me={me} onDone={(id) => { setCreating(false); load(); onChange(); if (id) setOpen(id); }} />;
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}><b>Your support tickets</b><button className="btn sm" onClick={() => setCreating(true)}>+ Ask for help</button></div>
      {err && <div className="error">{err}</div>}
      {!rows ? <div className="muted">Loading…</div> : !rows.length ? <div className="portal-empty">No tickets. Ask us anything with “Ask for help”.</div> : (
        <ul className="portal-list">
          {rows.map((t) => (
            <li key={t.id} className="portal-click" onClick={() => setOpen(t.id)}>
              <div className="portal-li-main"><b>#{t.number} {t.subject}</b><span className="small muted">Updated {when(t.updatedAt)}</span></div>
              <div className="portal-li-amt"><span className={`badge ${TICKET[t.status]?.[1] ?? 'grey'}`}>{TICKET[t.status]?.[0] ?? t.status}</span></div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function NewTicket({ org, me, onDone }: { org: string; me: Me; onDone: (id: string | null) => void }) {
  const [f, setF] = useState({ subject: '', description: '', workspaceId: me.workspaces[0]?.id ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await portalApi<{ id: string }>(org, '/tickets', { method: 'POST', body: { subject: f.subject, description: f.description, ...(f.workspaceId ? { workspaceId: f.workspaceId } : {}) } }); onDone(r.id); }
    catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <form onSubmit={save}>
      <h2 className="portal-h2">Ask for help</h2>
      {err && <div className="error">{err}</div>}
      {me.workspaces.length > 1 && <div className="field"><label htmlFor="t-ws">About</label><select id="t-ws" className="input" value={f.workspaceId} onChange={(e) => setF({ ...f, workspaceId: e.target.value })}>{me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>}
      <div className="field"><label htmlFor="t-sub">Subject</label><input id="t-sub" className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required minLength={3} maxLength={140} /></div>
      <div className="field"><label htmlFor="t-desc">How can we help?</label><textarea id="t-desc" className="input" rows={5} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required minLength={3} maxLength={5000} /></div>
      <div className="row end"><button type="button" className="btn ghost" onClick={() => onDone(null)}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button></div>
    </form>
  );
}

function TicketView({ org, id, onBack }: { org: string; id: string; onBack: () => void }) {
  const [t, setT] = useState<TicketDetail | null>(null);
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => portalApi<TicketDetail>(org, `/tickets/${id}`).then(setT).catch((e) => setErr(e.message)), [org, id]);
  useEffect(() => { load(); }, [load]);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await portalApi(org, `/tickets/${id}/messages`, { method: 'POST', body: { body } }); setBody(''); await load(); }
    catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); }
    setBusy(false);
  };
  if (!t) return <div className="muted">{err || 'Loading…'}</div>;
  return (
    <>
      <button className="btn sm ghost" onClick={onBack}>← All tickets</button>
      <h2 className="portal-h2">#{t.number} {t.subject} <span className={`badge ${TICKET[t.status]?.[1] ?? 'grey'}`}>{TICKET[t.status]?.[0] ?? t.status}</span></h2>
      <ul className="portal-thread">
        {t.description && <li className="me"><div className="small muted">You · {when(t.createdAt)}</div><p>{t.description}</p></li>}
        {t.messages.map((m) => <li key={m.id} className={m.fromCustomer ? 'me' : 'them'}><div className="small muted">{m.fromCustomer ? 'You' : 'Support team'} · {when(m.createdAt)}</div><p>{m.body}</p></li>)}
      </ul>
      {err && <div className="error">{err}</div>}
      {t.status === 'closed' ? <div className="portal-empty">This ticket is closed. Ask for help again if you need anything.</div> : (
        <form onSubmit={send}>
          <div className="field"><label htmlFor="t-reply">Your reply</label><textarea id="t-reply" className="input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} required maxLength={5000} /></div>
          <div className="row end"><button className="btn" disabled={busy || !body.trim()}>{busy ? 'Sending…' : 'Send reply'}</button></div>
        </form>
      )}
    </>
  );
}

function AccessList({ org }: { org: string }) {
  const { rows, err } = useList<Access>(org, '/access');
  const [copied, setCopied] = useState('');
  if (!rows) return <div className="muted">Loading…</div>;
  return (
    <>
      {err && <div className="error">{err}</div>}
      {!rows.length ? <div className="portal-empty">No course or software access yet.</div> : (
        <ul className="portal-list">
          {rows.map((a) => (
            <li key={a.id}>
              <div className="portal-li-main">
                <b>{a.name}</b>
                <span className="small muted">{day(a.startsAt)} → {a.expiresAt ? day(a.expiresAt) : 'no end date'}{a.daysLeft !== null ? ` · ${a.daysLeft} day(s) left` : ''}</span>
                {a.licenceKey && <span className="portal-key"><code>{a.licenceKey}</code><button className="btn sm ghost" onClick={() => { navigator.clipboard?.writeText(a.licenceKey!).catch(() => undefined); setCopied(a.id); }}>{copied === a.id ? 'Copied' : 'Copy'}</button></span>}
              </div>
              <div className="portal-li-amt"><span className={`badge ${ACCESS[a.state]?.[1] ?? 'grey'}`}>{ACCESS[a.state]?.[0] ?? a.state}</span></div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Docs({ org }: { org: string }) {
  const { rows, err } = useList<Doc>(org, '/documents');
  const [msg, setMsg] = useState('');
  const openDoc = async (d: Doc) => {
    setMsg('');
    const w = window.open('', '_blank');
    try {
      const blob = await portalApi<Blob>(org, `/documents/${d.id}/file`, { blob: true });
      const url = URL.createObjectURL(blob);
      if (w) w.location.href = url; else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { w?.close(); setMsg(e instanceof Error ? e.message : 'Failed'); }
  };
  if (!rows) return <div className="muted">Loading…</div>;
  return (
    <>
      {(err || msg) && <div className="error">{err || msg}</div>}
      {!rows.length ? <div className="portal-empty">No documents shared with you yet.</div> : (
        <ul className="portal-list">
          {rows.map((d) => (
            <li key={d.id}>
              <div className="portal-li-main"><b>{d.name}</b><span className="small muted">{day(d.createdAt)} · {d.contentType === 'application/pdf' ? 'PDF' : 'Picture'} · {Math.max(1, Math.round(d.size / 1024))} KB</span></div>
              <div className="portal-li-act"><button className="btn sm outline" onClick={() => openDoc(d)}>Open</button></div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
