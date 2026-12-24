'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { askConfirm } from '@/components/Dialogs';

const MODES = ['cash', 'upi', 'card', 'bank', 'cheque', 'online'] as const;
const MODE_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer', cheque: 'Cheque', online: 'Online' };
const RATES = [25, 300, 500, 1200, 1800, 2800, 4000];
const DC_LABEL: Record<string, string> = { in: 'India (zoho.in)', com: 'United States (zoho.com)', eu: 'Europe (zoho.eu)', 'com.au': 'Australia', jp: 'Japan', ca: 'Canada', sa: 'Saudi Arabia' };
const RESULT: Record<string, [boolean, string]> = { ZOHO_OK: [true, 'Zoho Books connected.'], ZOHO_NO_ORG: [false, 'That Zoho account has no Zoho Books organization.'], CANCELLED: [false, 'Connection cancelled.'], STATE_INVALID: [false, 'The connection link expired. Try again.'], FAILED: [false, 'Zoho did not accept the connection. Try again.'] };
const ENTITY: Record<string, string> = { customer: 'Customer', invoice: 'Invoice', payment: 'Payment', expense: 'Expense', ledger: 'Ledger', connection: 'Connection' };
const COUNT_LABEL: Record<string, string> = { customers: 'customers', invoices: 'invoices', payments: 'payments', receipts: 'receipts', expenses: 'expenses', cancelled: 'cancelled', pulled: 'payments from Zoho', waiting: 'waiting', mismatched: 'total differs', failed: 'failed', ledgers: 'ledgers', masters: 'ledgers', vouchers: 'vouchers', reached: 'reached' };
const istDay = (d: string | Date) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Failed');

interface TallyMap { company: string; partyGroup: string; partyName: 'name' | 'name_code'; salesLedger: string; cgstLedger: string; sgstLedger: string; igstLedger: string; roundOffLedger: string; inputGstLedger: string; salesType: string; creditType: string; receiptType: string; paymentType: string; modeLedgers: Record<string, string>; expenseLedgers: Record<string, string>; includeExpenses: boolean }
interface ZohoMap { taxes: Record<string, { intra?: string; inter?: string }>; modes: Record<string, string>; depositAccountId: string; pullPayments: boolean }
interface Overview {
  defaultFrom: string; categories: { id: string; name: string }[]; dcs: string[];
  tally: { saved: boolean; url: string; mapping: TallyMap; syncFrom: string | null; lastSyncAt: string | null; lastError: string | null; records: Record<string, number> };
  zoho: { configured: boolean; callbackUrl: string; status: string; connectedAt: string | null; organizationId: string | null; orgName: string | null; organizations: { id: string; name: string }[]; mapping: ZohoMap; autoSync: boolean; syncFrom: string | null; lastSyncAt: string | null; lastError: string | null; records: Record<string, number> };
}
interface Run { id: string; provider: string; kind: string; trigger: string; status: string; counts: Record<string, number>; errors: { entity: string; ref: string; message: string }[]; startedAt: string; finishedAt: string | null; by: string | null }
type Msg = { ok?: string; err?: string };

const summary = (c: Record<string, number>) => Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${v} ${COUNT_LABEL[k] ?? k}`).join(', ') || 'Nothing new';

/** Send invoices, payments and expenses to Tally or Zoho Books, with a log of every run. */
export default function AccountingPage() {
  const [tab, setTab] = useState<'zoho' | 'tally' | 'log'>('zoho');
  const [o, setO] = useState<Overview | null>(null);
  const [msg, setMsg] = useState<Msg>({});
  const load = useCallback(() => { api<Overview>('/api/v1/accounting', { noWorkspace: true }).then(setO).catch((e) => setMsg({ err: errText(e) })); }, []);
  useEffect(() => {
    load();
    const r = new URLSearchParams(window.location.search).get('result');
    if (r) { const [ok, text] = RESULT[r] ?? [false, 'Connection failed.']; setMsg(ok ? { ok: text } : { err: text }); window.history.replaceState(null, '', '/app/accounting'); }
  }, [load]);

  return (
    <>
      <div className="page-head">
        <div><h1>Accounting sync</h1><div className="small muted">Send invoices, receipts and expenses to Tally or Zoho Books, so your accountant does not type them again.</div></div>
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <button className={`btn sm ${tab === 'zoho' ? '' : 'outline'}`} onClick={() => setTab('zoho')}>Zoho Books</button>
        <button className={`btn sm ${tab === 'tally' ? '' : 'outline'}`} onClick={() => setTab('tally')}>Tally</button>
        <button className={`btn sm ${tab === 'log' ? '' : 'outline'}`} onClick={() => setTab('log')}>Sync log</button>
      </div>
      {msg.ok && <div className="notice">{msg.ok}</div>}
      {msg.err && <div className="error">{msg.err}</div>}
      {!o ? <p className="muted">Loading…</p> : tab === 'zoho' ? <Zoho o={o} reload={load} setMsg={setMsg} /> : tab === 'tally' ? <Tally o={o} reload={load} setMsg={setMsg} /> : <Log />}
    </>
  );
}

function Records({ provider, counts }: { provider: string; counts: Record<string, number> }) {
  const [rows, setRows] = useState<{ id: string; entity: string; label: string; error: string | null; updatedAt: string }[] | null>(null);
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="camp-top acct-head">
        <h2>What has been sent</h2>
        <div className="row">
          <span className="badge ok">{counts.synced ?? 0} sent</span>
          {!!counts.cancelled && <span className="badge grey">{counts.cancelled} cancelled there</span>}
          <span className={`badge ${counts.failed ? 'bad' : 'grey'}`}>{counts.failed ?? 0} failed</span>
          {!!counts.failed && <button className="btn sm ghost" onClick={() => api(`/api/v1/accounting/records?provider=${provider}&state=failed`, { noWorkspace: true }).then(setRows)}>Show failed</button>}
        </div>
      </div>
      {rows && (rows.length ? (
        <div className="table-wrap"><table className="table acct-fail" data-cards>
          <thead><tr><th>Item</th><th>Why</th><th>When</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td data-label="Item"><span className="small muted">{ENTITY[r.entity] ?? r.entity}</span> {r.label}</td><td data-label="Why" className="small">{r.error}</td><td data-label="When" className="small muted">{when(r.updatedAt)}</td></tr>)}</tbody>
        </table></div>
      ) : <p className="small muted">Nothing failed.</p>)}
      <p className="small muted" style={{ marginTop: 8 }}>Failed items are tried again on the next sync, after you fix the cause.</p>
    </div>
  );
}

function Zoho({ o, reload, setMsg }: { o: Overview; reload: () => void; setMsg: (m: Msg) => void }) {
  const z = o.zoho;
  const [dc, setDc] = useState('in');
  const [f, setF] = useState({ organizationId: z.organizationId ?? '', syncFrom: istDay(z.syncFrom ?? o.defaultFrom), autoSync: z.autoSync, mapping: z.mapping });
  const [taxes, setTaxes] = useState<{ tax_id: string; tax_name: string; tax_percentage: number }[] | null>(null);
  const [busy, setBusy] = useState('');
  const connected = z.status === 'active' || z.status === 'error';
  const setMap = (p: Partial<ZohoMap>) => setF({ ...f, mapping: { ...f.mapping, ...p } });

  async function connect() {
    setBusy('connect');
    try { const r = await api<{ url: string }>('/api/v1/accounting/zoho/start', { method: 'POST', body: { dc }, noWorkspace: true }); window.location.href = r.url; }
    catch (e) { setMsg({ err: errText(e) }); setBusy(''); }
  }
  async function loadTaxes() {
    setBusy('taxes');
    try {
      const r = await api<{ taxes: typeof taxes; guess: ZohoMap['taxes'] }>('/api/v1/accounting/zoho/taxes', { noWorkspace: true });
      setTaxes(r.taxes);
      const merged = { ...f.mapping.taxes };
      for (const [rate, g] of Object.entries(r.guess)) merged[rate] = { intra: merged[rate]?.intra || g.intra, inter: merged[rate]?.inter || g.inter };
      setMap({ taxes: merged }); setMsg({ ok: 'Taxes loaded from Zoho. Check the choices, then save.' });
    } catch (e) { setMsg({ err: errText(e) }); }
    setBusy('');
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy('save');
    const clean = Object.fromEntries(Object.entries(f.mapping.taxes).map(([k, v]) => [k, { ...(v.intra ? { intra: v.intra } : {}), ...(v.inter ? { inter: v.inter } : {}) }]));
    try { await api('/api/v1/accounting/zoho', { method: 'PUT', body: { ...f, organizationId: f.organizationId || undefined, mapping: { ...f.mapping, taxes: clean } }, noWorkspace: true }); setMsg({ ok: 'Zoho Books settings saved.' }); reload(); }
    catch (err) { setMsg({ err: errText(err) }); }
    setBusy('');
  }
  async function sync() {
    setBusy('sync');
    try { const r = await api<Run>('/api/v1/accounting/zoho/sync', { method: 'POST', noWorkspace: true }); setMsg(r.status === 'failed' ? { err: r.errors[0]?.message ?? 'Sync failed' } : { ok: `Sync ${r.status === 'ok' ? 'done' : 'partly done'}: ${summary(r.counts)}.` }); reload(); }
    catch (e) { setMsg({ err: errText(e) }); }
    setBusy('');
  }
  async function disconnect() {
    if (!await askConfirm('Disconnect Zoho Books? Nothing already sent is removed from Zoho or UBOS.', 'Disconnect')) return;
    try { await api('/api/v1/accounting/zoho/disconnect', { method: 'POST', noWorkspace: true }); setMsg({ ok: 'Zoho Books disconnected.' }); reload(); }
    catch (e) { setMsg({ err: errText(e) }); }
  }

  if (!z.configured) return (
    <div className="card"><h2>Zoho Books</h2>
      <p className="small">Zoho Books has not been set up on this server yet. The server owner creates a Zoho API client (api-console.zoho.in, &ldquo;Server-based application&rdquo;) and sets ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET.</p>
      <p className="small muted">Redirect URL to give Zoho: <code>{z.callbackUrl}</code></p>
    </div>
  );
  if (!connected) return (
    <div className="card" style={{ maxWidth: 560 }}>
      <h2>Connect Zoho Books</h2>
      <p className="small">Customers, issued invoices and payments go to Zoho Books. Payments your accountant records in Zoho come back to the invoice here.</p>
      <div className="field"><label>Zoho data centre</label><select className="input" value={dc} onChange={(e) => setDc(e.target.value)}>{o.dcs.map((d) => <option key={d} value={d}>{DC_LABEL[d] ?? d}</option>)}</select></div>
      <button className="btn" disabled={busy === 'connect'} onClick={connect}>{busy === 'connect' ? 'Opening Zoho…' : 'Connect Zoho Books'}</button>
      {z.status === 'disconnected' && <p className="small muted" style={{ marginTop: 8 }}>Disconnected earlier. What was sent before is remembered, so nothing is sent twice.</p>}
    </div>
  );
  return (
    <>
      <div className="card">
        <div className="camp-top acct-head">
          <div><h2>Zoho Books {z.status === 'error' ? <span className="badge bad">Needs reconnecting</span> : <span className="badge ok">Connected</span>}</h2>
            <div className="small muted">{z.orgName ?? 'Choose an organization'} · last sync {when(z.lastSyncAt)}</div></div>
          <div className="row">
            <button className="btn sm" disabled={!!busy || !z.organizationId} onClick={sync}>{busy === 'sync' ? 'Syncing…' : 'Sync now'}</button>
            {z.status === 'error' && <button className="btn sm outline" onClick={connect}>Reconnect</button>}
            <button className="btn sm ghost" onClick={disconnect}>Disconnect</button>
          </div>
        </div>
        {z.lastError && <div className="error">Last problem: {z.lastError}</div>}
        <form onSubmit={save}>
          <div className="grid cols-3">
            <div className="field"><label>Organization</label>
              <select className="input" value={f.organizationId} onChange={(e) => setF({ ...f, organizationId: e.target.value })}><option value="">Choose…</option>{z.organizations.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
            <div className="field"><label>Send invoices and payments from</label><input className="input" type="date" value={f.syncFrom} onChange={(e) => setF({ ...f, syncFrom: e.target.value })} /></div>
            <div className="field"><label>Zoho deposit account ID (optional)</label><input className="input" value={f.mapping.depositAccountId} onChange={(e) => setMap({ depositAccountId: e.target.value })} placeholder="Zoho's default" /></div>
          </div>
          <label className="row small acct-check"><input type="checkbox" checked={f.autoSync} onChange={(e) => setF({ ...f, autoSync: e.target.checked })} /> Sync on its own every 15 minutes</label>
          <label className="row small acct-check"><input type="checkbox" checked={f.mapping.pullPayments} onChange={(e) => setMap({ pullPayments: e.target.checked })} /> Bring back payments recorded in Zoho on these invoices</label>

          <h3 style={{ margin: '16px 0 6px', fontSize: 14 }}>Taxes</h3>
          <p className="small muted">Which Zoho tax to use for each GST rate: a CGST + SGST group within your state, IGST for other states.</p>
          <button type="button" className="btn sm outline" disabled={busy === 'taxes'} onClick={loadTaxes}>{busy === 'taxes' ? 'Loading…' : 'Load taxes from Zoho'}</button>
          <div className="table-wrap" style={{ marginTop: 8 }}><table className="table acct-tax" data-cards>
            <thead><tr><th>GST</th><th>Same state</th><th>Other state</th></tr></thead>
            <tbody>{RATES.map((r) => {
              const v = f.mapping.taxes[String(r)] ?? {};
              const pick = (side: 'intra' | 'inter') => taxes
                ? <select className="input" value={v[side] ?? ''} onChange={(e) => setMap({ taxes: { ...f.mapping.taxes, [r]: { ...v, [side]: e.target.value } } })}><option value="">Not set</option>{taxes.filter((t) => Math.round(t.tax_percentage * 100) === r).map((t) => <option key={t.tax_id} value={t.tax_id}>{t.tax_name}</option>)}</select>
                : <span className="small">{v[side] ? `Set (${v[side]})` : <span className="muted">Not set</span>}</span>;
              return <tr key={r}><td data-label="GST"><b>{r / 100}%</b></td><td data-label="Same state">{pick('intra')}</td><td data-label="Other state">{pick('inter')}</td></tr>;
            })}</tbody>
          </table></div>

          <h3 style={{ margin: '16px 0 6px', fontSize: 14 }}>Payment modes</h3>
          <div className="grid cols-3">{MODES.map((m) => <div key={m} className="field"><label>{MODE_LABEL[m]}</label><input className="input" value={f.mapping.modes[m] ?? ''} onChange={(e) => setMap({ modes: { ...f.mapping.modes, [m]: e.target.value } })} /></div>)}</div>
          <div className="row end"><button className="btn" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save'}</button></div>
        </form>
      </div>
      <Records provider="zoho" counts={z.records} />
    </>
  );
}

function Tally({ o, reload, setMsg }: { o: Overview; reload: () => void; setMsg: (m: Msg) => void }) {
  const t = o.tally;
  const [f, setF] = useState({ url: t.url, syncFrom: istDay(t.syncFrom ?? o.defaultFrom), mapping: t.mapping });
  const [busy, setBusy] = useState('');
  const [range, setRange] = useState({ from: istDay(o.defaultFrom), to: istDay(new Date()), fixed: false });
  const [showLedgers, setShowLedgers] = useState(!t.saved);
  const m = f.mapping;
  const setMap = (p: Partial<TallyMap>) => setF({ ...f, mapping: { ...m, ...p } });
  const L = (key: keyof TallyMap, label: string) => <div className="field"><label>{label}</label><input className="input" value={m[key] as string} onChange={(e) => setMap({ [key]: e.target.value } as Partial<TallyMap>)} /></div>;

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy('save');
    try { await api('/api/v1/accounting/tally', { method: 'PUT', body: f, noWorkspace: true }); setMsg({ ok: 'Tally settings saved.' }); reload(); }
    catch (err) { setMsg({ err: errText(err) }); }
    setBusy('');
  }
  async function test() {
    setBusy('test');
    try { const r = await api<{ ok: boolean; message: string }>('/api/v1/accounting/tally/test', { method: 'POST', noWorkspace: true }); setMsg(r.ok ? { ok: `Tally answered: ${r.message}` } : { err: r.message }); }
    catch (e) { setMsg({ err: errText(e) }); }
    setBusy('');
  }
  async function push() {
    setBusy('push');
    try { const r = await api<Run>('/api/v1/accounting/tally/push', { method: 'POST', noWorkspace: true }); setMsg(r.status === 'failed' ? { err: r.errors[0]?.message ?? 'Push failed' } : { ok: `Sent to Tally: ${summary(r.counts)}.${r.errors.length ? ` ${r.errors.length} problem(s), see the log.` : ''}` }); reload(); }
    catch (e) { setMsg({ err: errText(e) }); }
    setBusy('');
  }
  async function download(part: 'masters' | 'vouchers') {
    setBusy(part);
    try {
      const body = await api<Blob>(`/api/v1/accounting/tally/export?${new URLSearchParams({ part, from: range.from, to: range.to, fixed: range.fixed ? '1' : '0' })}`, { noWorkspace: true });
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'application/xml' })); a.download = `tally-${part}-${range.from}-to-${range.to}.xml`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { setMsg({ err: errText(e) }); }
    setBusy('');
  }

  return (
    <>
      <div className="card">
        <div className="camp-top acct-head">
          <div><h2>Download for Tally</h2><div className="small muted">Import the files in Tally: Gateway of Tally → Import → Masters (ledgers first), then Transactions (vouchers).</div></div>
        </div>
        <div className="grid cols-3">
          <div className="field"><label>From</label><input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
          <div className="field"><label>To</label><input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
          <div className="field acct-dl"><label>&nbsp;</label><div className="row">
            <button className="btn outline" disabled={!!busy} onClick={() => download('masters')}>{busy === 'masters' ? 'Preparing…' : 'Ledgers (XML)'}</button>
            <button className="btn outline" disabled={!!busy} onClick={() => download('vouchers')}>{busy === 'vouchers' ? 'Preparing…' : 'Vouchers (XML)'}</button>
          </div></div>
        </div>
        <label className="row small acct-check"><input type="checkbox" checked={range.fixed} onChange={(e) => setRange({ ...range, fixed: e.target.checked })} /> Also create the sales, GST, round-off, cash/bank and expense ledgers (for a new Tally company)</label>
      </div>

      <form className="card" style={{ marginTop: 14 }} onSubmit={save}>
        <div className="camp-top acct-head">
          <div><h2>Send straight to Tally</h2><div className="small muted">Tally must be open with its HTTP port on (F1 → Settings → Connectivity, port 9000). Last sent {when(t.lastSyncAt)}.</div></div>
          <div className="row">
            <button type="button" className="btn sm outline" disabled={!!busy || !t.saved} onClick={test}>{busy === 'test' ? 'Checking…' : 'Check connection'}</button>
            <button type="button" className="btn sm" disabled={!!busy || !t.saved} onClick={push}>{busy === 'push' ? 'Sending…' : 'Send new entries'}</button>
          </div>
        </div>
        {t.lastError && <div className="error">Last problem: {t.lastError}</div>}
        <div className="grid cols-3">
          <div className="field"><label>Tally address</label><input className="input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="http://192.168.1.20:9000" /></div>
          <div className="field"><label>Send entries from</label><input className="input" type="date" value={f.syncFrom} onChange={(e) => setF({ ...f, syncFrom: e.target.value })} /></div>
          {L('company', 'Tally company (empty = the open one)')}
        </div>
        <p className="small muted">Only entries not yet in Tally are sent. Cancelled invoices and voided payments or expenses are cancelled in Tally too.</p>
        <button type="button" className="btn sm ghost" onClick={() => setShowLedgers(!showLedgers)}>{showLedgers ? 'Hide ledger names' : 'Ledger names and voucher types'}</button>
        {showLedgers && (
          <>
            <p className="small muted">Use the exact names from your Tally company. They are used for both downloads and sending.</p>
            <div className="grid cols-3">
              {L('partyGroup', 'Customer group')}
              <div className="field"><label>Customer ledger name</label><select className="input" value={m.partyName} onChange={(e) => setMap({ partyName: e.target.value as TallyMap['partyName'] })}><option value="name_code">Name (Customer ID)</option><option value="name">Name only</option></select></div>
              {L('salesLedger', 'Sales ledger')}
              {L('cgstLedger', 'CGST ledger')}{L('sgstLedger', 'SGST ledger')}{L('igstLedger', 'IGST ledger')}
              {L('roundOffLedger', 'Round-off ledger')}{L('inputGstLedger', 'Input GST ledger (expenses)')}
              {L('salesType', 'Sales voucher type')}{L('creditType', 'Credit note voucher type')}{L('receiptType', 'Receipt voucher type')}{L('paymentType', 'Payment voucher type')}
            </div>
            <h3 style={{ margin: '12px 0 6px', fontSize: 14 }}>Cash and bank ledgers</h3>
            <div className="grid cols-3">{MODES.map((k) => <div key={k} className="field"><label>{MODE_LABEL[k]}</label><input className="input" value={m.modeLedgers[k] ?? ''} onChange={(e) => setMap({ modeLedgers: { ...m.modeLedgers, [k]: e.target.value } })} /></div>)}</div>
            <label className="row small acct-check"><input type="checkbox" checked={m.includeExpenses} onChange={(e) => setMap({ includeExpenses: e.target.checked })} /> Include expenses (as payment vouchers)</label>
            {m.includeExpenses && o.categories.length > 0 && (
              <>
                <h3 style={{ margin: '12px 0 6px', fontSize: 14 }}>Expense ledgers</h3>
                <div className="grid cols-3">{o.categories.map((c) => <div key={c.id} className="field"><label>{c.name}</label><input className="input" value={m.expenseLedgers[c.id] ?? ''} placeholder={c.name} onChange={(e) => setMap({ expenseLedgers: { ...m.expenseLedgers, [c.id]: e.target.value } })} /></div>)}</div>
              </>
            )}
          </>
        )}
        <div className="row end"><button className="btn" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save'}</button></div>
      </form>
      {t.saved && <Records provider="tally" counts={t.records} />}
    </>
  );
}

function Log() {
  const [rows, setRows] = useState<Run[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { api<Run[]>('/api/v1/accounting/runs', { noWorkspace: true }).then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <p className="muted">Loading…</p>;
  if (!rows.length) return <div className="card"><p className="small muted">No syncs yet.</p></div>;
  const KIND: Record<string, string> = { push: 'Sync', export: 'Download', test: 'Connection check', pull: 'Pull' };
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="table-wrap"><table className="table acct-log" data-cards>
        <thead><tr><th>When</th><th>What</th><th>Result</th><th>By</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td data-label="When" className="small">{when(r.startedAt)}</td>
            <td data-label="What">{r.provider === 'zoho' ? 'Zoho Books' : 'Tally'} · {KIND[r.kind] ?? r.kind}</td>
            <td data-label="Result">
              <span className={`badge ${r.status === 'ok' ? 'ok' : r.status === 'running' ? 'grey' : 'bad'}`}>{r.status === 'ok' ? 'Done' : r.status === 'partial' ? 'Partly done' : r.status === 'running' ? 'Running' : 'Failed'}</span>{' '}
              <span className="small">{summary(r.counts)}</span>
              {r.errors.length > 0 && <button className="btn sm ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide' : `${r.errors.length} problem${r.errors.length > 1 ? 's' : ''}`}</button>}
              {open === r.id && <ul className="small acct-errs">{r.errors.map((e, i) => <li key={i}><b>{ENTITY[e.entity] ?? e.entity}{e.ref ? ` ${e.ref}` : ''}:</b> {e.message}</li>)}</ul>}
            </td>
            <td data-label="By" className="small muted">{r.trigger === 'auto' ? 'Automatic' : r.by ?? '—'}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}
