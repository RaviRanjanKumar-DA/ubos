'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { askText } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { api, ApiError } from '@/lib/api';
import { AffiliateProgram } from '@/components/partners/AffiliateProgram';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';

interface Partner {
  id: string; code: string; name: string; kind: string; contactName: string | null; email: string | null; mobile: string | null; city: string | null; gstin: string | null;
  commissionPct: number; commissionFlatPaise: number; workspaceIds: string[]; managerId: string | null; managerName: string | null; status: string; notes: string | null;
  leads: number; won: number; pendingPaise: number; approvedPaise: number; paidPaise: number;
}
interface Commission { id: string; partnerId: string; partnerName: string; partnerCode: string; leadId: string; leadName: string; basePaise: number; pct: number; flatPaise: number; amountPaise: number; status: string; note: string | null; paidRef: string | null; paidAt: string | null; createdAt: string }
interface ReportRow { id: string; code: string; name: string; kind: string; leads: number; open: number; won: number; lost: number; conversionPct: number; dealPaise: number; commissionPaise: number; paidPaise: number }
interface Report { rows: ReportRow[]; byKind: { kind: string; leads: number; won: number; dealPaise: number; commissionPaise: number }[]; totals: { leads: number; allLeads: number; sharePct: number; won: number; dealPaise: number; commissionPaise: number } }
const KINDS: Record<string, string> = { partner: 'Partner', dealer: 'Dealer', referral: 'Referral partner', affiliate: 'Affiliate' };
const STATUS: Record<string, [string, string]> = { pending: ['Waiting for approval', 'warn'], approved: ['Approved', 'ok'], paid: ['Paid', 'ok'], cancelled: ['Cancelled', 'grey'] };
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

export default function PartnersRoute() {
  return <Suspense fallback={null}><PartnersPage /></Suspense>;
}

/** Partners & dealers (6.3): partners, their commissions and the channel sales report. */
function PartnersPage() {
  const params = useSearchParams();
  const { version, can } = useShell();
  const [tab, setTab] = useState<'partners' | 'commissions' | 'report' | 'affiliates'>((params.get('tab') as 'commissions') ?? 'partners');
  const [data, setData] = useState<{ canManage: boolean; portalUrl: string; partners: Partner[] } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [edit, setEdit] = useState<Partner | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api<typeof data>('/api/v1/partners').then(setData).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), []);
  useEffect(() => { load(); }, [load, version]);
  const run = async (fn: () => Promise<string>) => {
    try { setMsg({ type: 'notice', text: await fn() }); load(); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  if (!data) return msg ? <div className="error">{msg.text}</div> : <div className="card muted">Loading…</div>;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Partners &amp; dealers</h1>
          <p className="muted small page-note">Partners sign in at <a href={data.portalUrl} target="_blank" rel="noreferrer">{data.portalUrl.replace(/^https?:\/\//, '')}</a> with their email, register leads, follow them and see their commission. A won lead of a partner makes a commission to approve and pay.</p>
        </div>
        {data.canManage && tab === 'partners' && <button className="btn" onClick={() => setEdit('new')}>+ New partner</button>}
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="chips" style={{ marginBottom: 10 }}>
        <button className={`chip ${tab === 'partners' ? 'on' : ''}`} onClick={() => setTab('partners')}>Partners <span className="count">{data.partners.length}</span></button>
        <button className={`chip ${tab === 'commissions' ? 'on' : ''}`} onClick={() => setTab('commissions')}>Commissions</button>
        <button className={`chip ${tab === 'report' ? 'on' : ''}`} onClick={() => setTab('report')}>Channel sales report</button>
        {can('feature:svc.affiliates') && <button className={`chip ${tab === 'affiliates' ? 'on' : ''}`} onClick={() => setTab('affiliates')}>{t('Affiliate links')}</button>}
      </div>
      {tab === 'partners' && (!data.partners.length ? <div className="card empty">No partners yet.{data.canManage ? ' Add a partner or dealer, then send them the portal invitation.' : ''}</div> : (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Partner</th><th>Commission</th><th>Leads</th><th>Won</th><th>Pending</th><th>Paid</th><th /></tr></thead>
            <tbody>{data.partners.map((p) => (
              <tr key={p.id} style={p.status === 'paused' ? { opacity: 0.6 } : undefined}>
                <td><button className="link-btn" onClick={() => setOpen(open === p.id ? null : p.id)}><b>{p.name}</b></button> <span className="small muted">{p.code}</span> {p.status === 'paused' && <span className="badge grey">Paused</span>}{p.status === 'requested' && <span className="badge warn">{t('Wants to join')}</span>}{p.status === 'declined' && <span className="badge grey">{t('Declined')}</span>}
                  <div className="small muted">{KINDS[p.kind] ?? p.kind}{p.city ? ` · ${p.city}` : ''}{p.managerName ? ` · manager ${p.managerName}` : ''}</div></td>
                <td className="small">{[p.commissionPct ? `${p.commissionPct}%` : '', p.commissionFlatPaise ? `${inr(p.commissionFlatPaise)} / win` : ''].filter(Boolean).join(' + ') || '—'}</td>
                <td>{p.leads}</td><td>{p.won}</td>
                <td className="small">{inr(p.pendingPaise + p.approvedPaise)}</td><td className="small">{inr(p.paidPaise)}</td>
                <td><div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  {data.canManage && p.status === 'requested' && <><button className="btn sm" onClick={() => run(async () => { await api(`/api/v1/affiliates/requests/${p.id}`, { method: 'POST', body: { approve: true } }); return t('{name} can share links now. We emailed them.', { name: p.name }); })}>{t('Accept')}</button><button className="btn sm ghost" onClick={() => run(async () => { await api(`/api/v1/affiliates/requests/${p.id}`, { method: 'POST', body: { approve: false } }); return t('Request declined.'); })}>{t('Decline')}</button></>}
                  {data.canManage && p.status !== 'requested' && <button className="btn sm ghost" onClick={() => setEdit(p)}>Edit</button>}
                  {data.canManage && p.email && p.status === 'active' && <button className="btn sm ghost" onClick={() => run(async () => { await api(`/api/v1/partners/${p.id}/invite`, { method: 'POST' }); return `Portal invitation sent to ${p.email}.`; })}>Invite</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
      {tab === 'partners' && open && <PartnerDetail id={open} />}
      {tab === 'commissions' && <Commissions canManage={data.canManage} partners={data.partners} />}
      {tab === 'report' && <ReportView />}
      {tab === 'affiliates' && <AffiliateProgram canManage={data.canManage} />}
      {edit && <PartnerDialog p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={(t) => { setEdit(null); setMsg({ type: 'notice', text: t }); load(); }} />}
    </>
  );
}

function PartnerDetail({ id }: { id: string }) {
  const [d, setD] = useState<{ partner: Partner & { refCode: string; payTo: string | null }; visits: number; lastSeenAt: string | null; leads: { id: string; name: string; workspace: string; stage: string; isWon: boolean; isLost: boolean; createdAt: string }[] } | null>(null);
  useEffect(() => { setD(null); api<typeof d>(`/api/v1/partners/${id}`).then(setD).catch(() => setD(null)); }, [id]);
  if (!d) return <div className="card muted small">Loading…</div>;
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>{d.partner.name} <span className="small muted">{d.partner.code}</span></h2>
      <div className="small muted">{[d.partner.contactName, d.partner.email, d.partner.mobile, d.partner.gstin ? `GSTIN ${d.partner.gstin}` : ''].filter(Boolean).join(' · ')}{d.lastSeenAt ? ` · last in the portal ${day(d.lastSeenAt)}` : ' · not signed in yet'}</div>
      <div className="small muted">{t('Link code')}: <b>{d.partner.refCode}</b> · {t('{n} visits through their links', { n: d.visits })}{d.partner.payTo && <> · {t('Pay to')}: <b>{d.partner.payTo}</b></>}</div>
      {d.partner.notes && <p className="small">{d.partner.notes}</p>}
      {!d.leads.length ? <div className="small muted" style={{ marginTop: 8 }}>No leads you can see.</div> : (
        <table className="table" style={{ marginTop: 8 }}>
          <thead><tr><th>Lead</th><th>Business line</th><th>Stage</th><th>Added</th></tr></thead>
          <tbody>{d.leads.map((l) => <tr key={l.id}><td><Link href={`/app/leads/${l.id}`}>{l.name}</Link></td><td className="small">{l.workspace}</td><td><span className={`badge ${l.isWon ? 'ok' : l.isLost ? 'bad' : 'grey'}`}>{l.stage}</span></td><td className="small">{day(l.createdAt)}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

function PartnerDialog({ p, onClose, onDone }: { p: Partner | null; onClose: () => void; onDone: (t: string) => void }) {
  const { me } = useShell();
  const [people, setPeople] = useState<{ id: string; name: string; isActive: boolean }[]>([]);
  const [f, setF] = useState({
    name: p?.name ?? '', kind: p?.kind ?? 'partner', contactName: p?.contactName ?? '', email: p?.email ?? '', mobile: p?.mobile ?? '', city: p?.city ?? '', gstin: p?.gstin ?? '',
    pct: String(p?.commissionPct ?? 0), flat: String((p?.commissionFlatPaise ?? 0) / 100), workspaceIds: p?.workspaceIds ?? [], managerId: p?.managerId ?? '', status: p?.status ?? 'active', notes: p?.notes ?? '',
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<typeof people>('/api/v1/users').then((u) => setPeople(u.filter((x) => x.isActive))).catch(() => setPeople([])); }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const body = { name: f.name, kind: f.kind, contactName: f.contactName || null, email: f.email || null, mobile: f.mobile || null, city: f.city || null, gstin: f.gstin || null, commissionPct: Number(f.pct) || 0, commissionFlatPaise: toPaise(f.flat) ?? 0, workspaceIds: f.workspaceIds, managerId: f.managerId || null, status: f.status, notes: f.notes || null };
    try {
      await api(p ? `/api/v1/partners/${p.id}` : '/api/v1/partners', { method: p ? 'PATCH' : 'POST', body });
      onDone(p ? 'Saved.' : `${f.name} added. Use Invite to send them the portal link.`);
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  const toggleWs = (id: string) => setF({ ...f, workspaceIds: f.workspaceIds.includes(id) ? f.workspaceIds.filter((x) => x !== id) : [...f.workspaceIds, id] });
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 640, maxHeight: '92vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>{p ? `Edit ${p.name}` : 'New partner'}</h2>
        {err && <div className="error">{err}</div>}
        <div className="cr-form">
          <div className="field"><label htmlFor="pf-name">Firm / name</label><input id="pf-name" className="input" value={f.name} onChange={set('name')} required minLength={2} maxLength={120} autoFocus /></div>
          <div className="field"><label htmlFor="pf-kind">Type</label><select id="pf-kind" className="input" value={f.kind} onChange={set('kind')}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="pf-contact">Contact person</label><input id="pf-contact" className="input" value={f.contactName} onChange={set('contactName')} maxLength={120} /></div>
          <div className="field"><label htmlFor="pf-email">Email (portal sign-in)</label><input id="pf-email" className="input" type="email" value={f.email} onChange={set('email')} /></div>
          <div className="field"><label htmlFor="pf-mob">Mobile</label><input id="pf-mob" className="input" type="tel" value={f.mobile} onChange={set('mobile')} /></div>
          <div className="field"><label htmlFor="pf-city">City</label><input id="pf-city" className="input" value={f.city} onChange={set('city')} maxLength={80} /></div>
          <div className="field"><label htmlFor="pf-gst">GSTIN (optional)</label><input id="pf-gst" className="input" value={f.gstin} onChange={set('gstin')} maxLength={15} /></div>
          <div className="field"><label htmlFor="pf-mgr">Channel manager</label><select id="pf-mgr" className="input" value={f.managerId} onChange={set('managerId')}><option value="">None (usual lead assignment)</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
          <div className="field"><label htmlFor="pf-pct">Commission %</label><input id="pf-pct" className="input" type="number" min={0} max={50} step="0.1" value={f.pct} onChange={set('pct')} /></div>
          <div className="field"><label htmlFor="pf-flat">Plus fixed ₹ per won lead</label><input id="pf-flat" className="input" type="number" min={0} step="1" value={f.flat} onChange={set('flat')} /></div>
          {p && <div className="field"><label htmlFor="pf-status">Status</label><select id="pf-status" className="input" value={f.status} onChange={set('status')}><option value="active">Active</option><option value="paused">Paused (signed out, cannot register)</option></select></div>}
        </div>
        <div className="field">
          <label>Business lines they can register leads into <span className="small muted">(none ticked = all)</span></label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{me.workspaces.map((w) => <label key={w.id} className={`badge ${f.workspaceIds.includes(w.id) ? '' : 'grey'}`} style={{ cursor: 'pointer' }}><input type="checkbox" style={{ margin: 0 }} checked={f.workspaceIds.includes(w.id)} onChange={() => toggleWs(w.id)} />{w.name}</label>)}</div>
        </div>
        <div className="field"><label htmlFor="pf-notes">Notes (only the team sees these)</label><textarea id="pf-notes" className="input" style={{ height: 60, paddingTop: 8 }} value={f.notes} onChange={set('notes')} maxLength={2000} /></div>
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
}

function Commissions({ canManage, partners }: { canManage: boolean; partners: Partner[] }) {
  const [status, setStatus] = useState('pending');
  const [partnerId, setPartnerId] = useState('');
  const [rows, setRows] = useState<Commission[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Commission[]>(`/api/v1/partners/commissions?${new URLSearchParams({ ...(status ? { status } : {}), ...(partnerId ? { partnerId } : {}) })}`).then(setRows).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed')), [status, partnerId]);
  useEffect(() => { setRows(null); load(); }, [load]);
  const move = async (c: Commission, to: string) => {
    setErr('');
    let paidRef: string | undefined, note: string | undefined;
    if (to === 'paid') { paidRef = (await askText('Payment reference (UTR, cheque no.)')) ?? undefined; if (!paidRef) return; }
    if (to === 'cancelled') { note = (await askText('Why is it cancelled?')) ?? undefined; if (note === undefined) return; }
    try { await api(`/api/v1/partners/commissions/${c.id}/status`, { method: 'POST', body: { status: to, ...(paidRef ? { paidRef } : {}), ...(note ? { note } : {}) } }); load(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  const total = (rows ?? []).reduce((n, r) => n + r.amountPaise, 0);
  return (
    <>
      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <select className="input" style={{ maxWidth: 220 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="input" style={{ maxWidth: 260 }} value={partnerId} onChange={(e) => setPartnerId(e.target.value)} aria-label="Partner"><option value="">All partners</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {rows && rows.length > 0 && <span className="small muted">{rows.length} · {inr(total)}</span>}
      </div>
      {err && <div className="error">{err}</div>}
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? <div className="card empty">Nothing here.</div> : (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Partner</th><th>Lead</th><th>Deal value</th><th>Commission</th><th>Status</th><th /></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                <td><b>{c.partnerName}</b> <span className="small muted">{c.partnerCode}</span><div className="small muted">{day(c.createdAt)}</div></td>
                <td><Link href={`/app/leads/${c.leadId}`}>{c.leadName}</Link></td>
                <td className="small">{inr(c.basePaise)}</td>
                <td><b>{inr(c.amountPaise)}</b><div className="small muted">{[c.pct ? `${c.pct}%` : '', c.flatPaise ? `+ ${inr(c.flatPaise)}` : ''].filter(Boolean).join(' ')}</div></td>
                <td><span className={`badge ${STATUS[c.status]?.[1] ?? 'grey'}`}>{STATUS[c.status]?.[0] ?? c.status}</span>{c.paidRef && <div className="small muted">{c.paidRef}</div>}{c.note && <div className="small muted">{c.note}</div>}</td>
                <td><div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  {canManage && c.status === 'pending' && <button className="btn sm" onClick={() => move(c, 'approved')}>Approve</button>}
                  {canManage && c.status === 'approved' && <button className="btn sm" onClick={() => move(c, 'paid')}>Mark paid</button>}
                  {canManage && (c.status === 'pending' || c.status === 'approved') && <button className="btn sm ghost" onClick={() => move(c, 'cancelled')}>Cancel</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ReportView() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [r, setR] = useState<Report | null>(null);
  useEffect(() => { api<Report>(`/api/v1/partners/report?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`).then(setR).catch(() => setR(null)); }, [from, to]);
  return (
    <>
      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <label className="small" htmlFor="rp-from">Leads added from</label><input id="rp-from" className="input" type="date" style={{ maxWidth: 170 }} value={from} onChange={(e) => setFrom(e.target.value)} />
        <label className="small" htmlFor="rp-to">to</label><input id="rp-to" className="input" type="date" style={{ maxWidth: 170 }} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {!r ? <div className="card muted">Loading…</div> : (
        <>
          <div className="list-kpis card">
            <div><b>{r.totals.leads}</b><span className="small muted">partner leads ({r.totals.sharePct}% of all)</span></div>
            <div><b>{r.totals.won}</b><span className="small muted">won</span></div>
            <div><b>{inr(r.totals.dealPaise)}</b><span className="small muted">deal value</span></div>
            <div><b>{inr(r.totals.commissionPaise)}</b><span className="small muted">commission</span></div>
          </div>
          {r.byKind.length > 0 && <div className="chips" style={{ margin: '10px 0' }}>{r.byKind.map((k) => <span key={k.kind} className="chip static">{KINDS[k.kind] ?? k.kind}: {k.leads} leads · {k.won} won · {inr(k.dealPaise)}</span>)}</div>}
          {!r.rows.length ? <div className="card empty">No partner leads in this period.</div> : (
            <div className="card table-wrap">
              <table className="table">
                <thead><tr><th>Partner</th><th>Leads</th><th>Open</th><th>Won</th><th>Closed</th><th>Conversion</th><th>Deal value</th><th>Commission</th><th>Paid</th></tr></thead>
                <tbody>{r.rows.map((x) => <tr key={x.id}><td><b>{x.name}</b> <span className="small muted">{x.code} · {KINDS[x.kind] ?? x.kind}</span></td><td>{x.leads}</td><td>{x.open}</td><td>{x.won}</td><td>{x.lost}</td><td>{x.conversionPct}%</td><td>{inr(x.dealPaise)}</td><td>{inr(x.commissionPaise)}</td><td>{inr(x.paidPaise)}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
