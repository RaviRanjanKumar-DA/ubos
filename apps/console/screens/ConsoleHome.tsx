'use client';

import { askConfirm } from '@ubos/ui/Dialogs';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Icon } from '@ubos/ui/Icon';
import { Pricing } from '../components/Pricing';
import { Offers } from '../components/Offers';
import { BusinessLinePicker, PickedLine } from '@ubos/ui/BusinessLinePicker';
import { Dashboard } from '../components/Dashboard';
import { Licences } from '../components/Licences';
import { SalesLeads } from '../components/SalesLeads';
import { Invoices } from '../components/Invoices';
import { CustomerProfile } from '../components/CustomerProfile';
import { CompanySettings } from '../components/CompanySettings';
import { OwnerProfile } from '../components/OwnerProfile';
import { AppReviews } from '../components/AppReviews';
import { SelfHosted } from '../components/SelfHosted';
import { consolePath, invoiceUrl } from '../lib/paths';
import { LogoMark } from '@ubos/ui/Logo';

type View = 'dashboard' | 'leads' | 'tenants' | 'licences' | 'orders' | 'invoices' | 'pricing' | 'offers' | 'apps' | 'selfhost' | 'settings' | 'profile';
const VIEWS: Record<View, { tab?: string; title: string; note: string }> = {
  dashboard: { tab: 'Dashboard', title: 'Dashboard', note: 'Licence sales, renewals coming up and money waiting.' },
  leads: { tab: 'Sales leads', title: 'Sales leads', note: 'Everyone who started a sign-up on your website: paid, on trial or never finished. Call the unpaid ones and note what they said.' },
  tenants: { tab: 'Organizations', title: 'Organizations', note: 'Every company using UBOS, including your own (Tenant #1). Open one to manage its profile.' },
  licences: { tab: 'Licences', title: 'Licences', note: 'Every customer licence with its end date. Follow up on renewals before they lapse.' },
  orders: { tab: 'Orders & payments', title: 'Orders & payments', note: 'Licence and service orders from every organization. Confirm a payment to apply it.' },
  invoices: { tab: 'Invoices', title: 'Invoices', note: 'Tax invoices UBOS issued to customers.' },
  pricing: { tab: 'Plans & prices', title: 'Plans & prices', note: 'Create packages, change prices and choose what organizations can buy.' },
  offers: { tab: 'Offers', title: 'Offers & special prices', note: 'Discount codes for the website and Billing, and special prices for one customer.' },
  apps: { tab: 'Apps', title: 'App marketplace', note: 'Apps that partners and customers want to list for everyone. Check what they ask for before approving.' },
  selfhost: { tab: 'Self-hosted', title: 'Self-hosted', note: 'Licences for customers who run UBOS on their own server, and this server\'s own licence and version.' },
  settings: { tab: 'Settings', title: 'Settings', note: 'Your company profile, online payment, reminders, signup and trials, security keys.' },
  profile: { title: 'My profile', note: 'Your account, password, two-factor sign-in and devices.' },
};

interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: string;
  industry: string | null;
  isInternal: boolean;
  plan: string;
  planCode: string;
  licences: number;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  endsAt: string | null;
  signedUpVia: string;
  users: number;
  workspaces: number;
  mrrPaise: number;
  setup?: { done: number; total: number };
}
interface Metrics { mrrPaise: number; arrPaise: number; tenants: number; paying: number; trials: number; suspended: number; users: number }
interface Plan { code: string; name: string; pricePerUserPaise: number; maxWorkspaces: number | null; isPublic: boolean }

export default function ConsolePage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Tenant | null>(null);
  const [view, setView] = useState<View>('dashboard');
  const [profileOf, setProfileOf] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const meRes = await platformApi<{ name: string }>('/platform/v1/auth/me');
      setName(meRes.name);
      const [t, m, p] = await Promise.all([
        platformApi<Tenant[]>('/platform/v1/tenants'),
        platformApi<Metrics>('/platform/v1/metrics'),
        platformApi<Plan[]>('/platform/v1/plans'),
      ]);
      setTenants(t);
      setMetrics(m);
      setPlans(p);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        return router.replace(consolePath('/login'));
      }
      setError(e instanceof Error ? e.message : 'Failed');
    }
  }, [router]);

  useEffect(() => { load(); }, [load]);

  async function setStatus(t: Tenant, status: 'active' | 'suspended') {
    if (status === 'suspended' && !await askConfirm(`Suspend ${t.name}? Their users will be locked out until you reactivate.`)) return;
    try {
      await platformApi(`/platform/v1/tenants/${t.id}/status`, { method: 'PATCH', body: { status } });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    }
  }

  const statusBadge = (t: Tenant) =>
    t.status === 'suspended' ? <span className="badge bad">Suspended</span>
    : t.status === 'expired' ? <span className="badge bad">Paused (not renewed)</span>
    : t.status === 'grace' ? <span className="badge warn">Grace days</span>
    : t.subscriptionStatus === 'trialing' ? <span className="badge warn">Trial</span>
    : <span className="badge ok"><span className="dot" />Active</span>;

  return (
    <div style={{ minHeight: '100vh' }}>
      <header className="topbar">
        <div className="brand" style={{ padding: 0 }}><LogoMark size={32} className="logo" /> Platform Console</div>
        <div className="spacer" />
        <button className="btn ghost sm hide-sm" title="My profile, password and 2FA" onClick={() => setView('profile')}><Icon name="lock" className="ic" />{name}</button>
        <button className="btn ghost sm" title="Sign out" onClick={async () => { await platformApi('/platform/v1/auth/logout', { method: 'POST' }).catch(() => undefined); router.replace(consolePath('/login')); }}>
          <Icon name="logout" />
        </button>
      </header>
      <div className="content" style={{ margin: '0 auto' }}>
        <div className="page-head">
          <div>
            <h1>{VIEWS[view].title}</h1>
            <div className="muted small">{VIEWS[view].note}</div>
          </div>
          {(view === 'tenants' || view === 'dashboard') && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" className="ic" />Onboard company</button>}
        </div>
        {error && <div className="error">{error}</div>}
        <div className="dash-tabs" role="tablist">
          {(Object.keys(VIEWS) as View[]).filter((k) => VIEWS[k].tab).map((k) => (
            <button key={k} role="tab" aria-selected={view === k} className={`dash-tab${view === k ? ' on' : ''}`} onClick={() => setView(k)}>{VIEWS[k].tab}</button>
          ))}
        </div>
        {view === 'dashboard' && <Dashboard go={setView} />}
        {view === 'licences' && <Licences open={setProfileOf} />}
        {view === 'leads' && <SalesLeads open={setProfileOf} />}
        {view === 'invoices' && <Invoices />}
        {view === 'apps' && <AppReviews />}
        {view === 'selfhost' && <SelfHosted />}
        {view === 'orders' && <Orders onChanged={load} />}
        {view === 'pricing' && <Pricing onChanged={load} />}
        {view === 'offers' && <Offers tenants={tenants ?? []} />}
        {view === 'settings' && <><CompanySettings /><div className="mt-4" /><SignupSettings plans={plans} /><KeyRotation /></>}
        {view === 'profile' && <OwnerProfile onName={setName} />}
        {view === 'tenants' && <>
        {metrics && (
          <div className="grid cols-4" style={{ marginBottom: 14 }}>
            <div className="card kpi"><div className="label">MRR</div><div className="value">{rupees(metrics.mrrPaise)}</div></div>
            <div className="card kpi"><div className="label">ARR</div><div className="value">{rupees(metrics.arrPaise)}</div></div>
            <div className="card kpi"><div className="label">Organizations</div><div className="value">{metrics.tenants}</div><div className="small muted">{metrics.paying} paying · {metrics.trials} on trial</div></div>
            <div className="card kpi"><div className="label">Users across tenants</div><div className="value">{metrics.users}</div></div>
          </div>
        )}
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Organization</th><th>Plan</th><th>Status</th><th>Setup</th><th>Workspaces</th><th>Users</th><th>MRR</th><th /></tr></thead>
              <tbody>
                {tenants?.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <button className="link-btn" onClick={() => setProfileOf(t.id)}>{t.name}</button> {t.isInternal && <span className="badge" style={{ marginLeft: 4 }}>Tenant #1 · yours</span>}
                      <div className="small muted">{t.slug}.ubos.app · {t.industry ?? '—'}</div>
                    </td>
                    <td>{t.plan}</td>
                    <td>
                      {statusBadge(t)}
                      {t.endsAt && !t.isInternal && <div className="small muted">{t.subscriptionStatus === 'trialing' ? 'trial ends' : 'valid till'} {new Date(t.endsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</div>}
                      {t.signedUpVia === 'self_serve' && <div className="small muted">signed up online</div>}
                    </td>
                    <td className="small" title="Setup Guide steps done (available steps)">{t.setup ? `${Math.round((t.setup.done / Math.max(1, t.setup.total)) * 100)}% · ${t.setup.done}/${t.setup.total}` : '—'}</td>
                    <td>{t.workspaces}</td>
                    <td>{t.users}</td>
                    <td>{t.mrrPaise ? rupees(t.mrrPaise) : '—'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn sm ghost" onClick={() => setProfileOf(t.id)}>Profile</button>
                      {!t.isInternal && <button className="btn sm ghost" onClick={() => setEditing(t)}>Subscription</button>}
                      {!t.isInternal && (t.status === 'suspended'
                        ? <button className="btn sm outline" onClick={() => setStatus(t, 'active')}>Reactivate</button>
                        : <button className="btn sm danger" onClick={() => setStatus(t, 'suspended')}>Suspend</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!tenants && !error && <div className="empty">Loading…</div>}
          </div>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          MRR counts paid, non-internal subscriptions only. Trials and paid periods move to grace days and then pause on their own; your own company never does.
        </p>
        </>}
      </div>
      {editing && <SubscriptionDialog t={editing} plans={plans} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {profileOf && <CustomerProfile id={profileOf} onClose={() => setProfileOf(null)} onSaved={load} />}
      {adding && <Onboard plans={plans} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </div>
  );
}

function Onboard({ plans, onClose, onDone }: { plans: Plan[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', slug: '', industry: '', planCode: plans.find((p) => p.code === 'growth')?.code ?? plans[0]?.code ?? '', adminName: '', adminEmail: '', adminPassword: '' });
  const [lines, setLines] = useState<PickedLine[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const plan = plans.find((p) => p.code === f.planCode);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await platformApi('/platform/v1/tenants', {
        method: 'POST',
        body: {
          ...f,
          slug: f.slug || undefined,
          industry: f.industry || undefined,
          workspaces: lines,
        },
      });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed');
      setBusy(false);
    }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Onboard a new company</h2>
        {error && <div className="error">{error}</div>}
        <div className="grid cols-2">
          <div className="field"><label>Company name</label><input className="input" value={f.name} onChange={set('name')} required /></div>
          <div className="field"><label>Organization code</label><input className="input" value={f.slug} onChange={set('slug')} placeholder="auto from name" /></div>
          <div className="field"><label>Industry</label><input className="input" value={f.industry} onChange={set('industry')} placeholder="e.g. education" /></div>
          <div className="field">
            <label>Plan</label>
            <select className="input" value={f.planCode} onChange={set('planCode')}>
              {plans.filter((p) => p.isPublic || p.code === f.planCode).map((p) => <option key={p.code} value={p.code}>{p.name} · {p.pricePerUserPaise ? `${rupees(p.pricePerUserPaise)}/user/month` : 'custom price'}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Business lines</label>
          <BusinessLinePicker value={lines} onChange={setLines} max={plan?.maxWorkspaces ?? null} />
          <span className="small muted">Pick from the list or type your own name, e.g. Course or Software, and press Enter. You can add or rename them later from the company&apos;s profile. {plan?.maxWorkspaces ? `${plan.name} allows up to ${plan.maxWorkspaces}.` : 'Unlimited on this plan.'}</span>
        </div>
        <div className="grid cols-2">
          <div className="field"><label>Admin name</label><input className="input" value={f.adminName} onChange={set('adminName')} required /></div>
          <div className="field"><label>Admin email</label><input className="input" type="email" value={f.adminEmail} onChange={set('adminEmail')} required /></div>
        </div>
        <div className="field"><label>Temporary admin password</label><input className="input" type="password" value={f.adminPassword} onChange={set('adminPassword')} minLength={10} required /></div>
        <p className="small muted">Starts a 14-day trial with default roles, the integrations catalogue and one pipeline per workspace.</p>
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || !lines.length}>{busy ? 'Creating…' : 'Create organization'}</button>
        </div>
      </form>
    </div>
  );
}

interface PlatformOrder {
  id: string; number: string; cycle: string; status: 'pending' | 'paid' | 'cancelled'; totalPaise: number; createdAt: string; paidAt: string | null; paymentRef: string | null; paidVia?: string | null; invoiceId?: string | null;
  items: { name: string; quantity: number; kind: string }[]; tenant: { id: string; name: string; slug: string } | null;
}

/** Orders placed by organizations; the Platform Owner confirms the payment, which applies the licences. */
function Orders({ onChanged }: { onChanged: () => void }) {
  const [orders, setOrders] = useState<PlatformOrder[] | null>(null);
  const [status, setStatus] = useState<'' | 'pending' | 'paid' | 'cancelled'>('pending');
  const [paying, setPaying] = useState<PlatformOrder | null>(null);
  const [ref, setRef] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => {
    platformApi<PlatformOrder[]>('/platform/v1/orders').then(setOrders).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const shown = orders?.filter((o) => !status || o.status === status) ?? [];

  async function markPaid(e: React.FormEvent) {
    e.preventDefault();
    if (!paying) return;
    try {
      await platformApi(`/platform/v1/orders/${paying.id}/mark-paid`, { method: 'POST', body: { paymentRef: ref } });
      setPaying(null); setRef(''); load(); onChanged();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed'); }
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 10 }}>
        {(['pending', 'paid', 'cancelled', ''] as const).map((s) => (
          <button key={s || 'all'} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s === '' ? 'All' : s === 'pending' ? 'Waiting for payment' : s === 'paid' ? 'Paid' : 'Cancelled'}
            {s && orders && <span className="count">{orders.filter((o) => o.status === s).length}</span>}
          </button>
        ))}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card" style={{ padding: 0, marginBottom: 14 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 760 }}>
            <thead><tr><th>Order</th><th>Organization</th><th>Items</th><th>Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((o) => (
                <tr key={o.id}>
                  <td><b>{o.number}</b><div className="small muted">{new Date(o.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} · {o.cycle.replace('_', '-')}</div></td>
                  <td>{o.tenant?.name ?? '—'}<div className="small muted">{o.tenant?.slug}</div></td>
                  <td className="small">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</td>
                  <td>{rupees(o.totalPaise)}</td>
                  <td>
                    <span className={`badge ${o.status === 'paid' ? 'ok' : o.status === 'pending' ? 'warn' : 'grey'}`}>{o.status}</span>
                    {o.paymentRef && <div className="small muted">ref {o.paymentRef}{o.paidVia === 'online' ? ' · paid online' : ''}</div>}
                    {o.invoiceId && <a className="small" href={invoiceUrl(o.invoiceId)} target="_blank" rel="noreferrer">Invoice</a>}
                  </td>
                  <td style={{ textAlign: 'right' }}>{o.status === 'pending' && <button className="btn sm" onClick={() => setPaying(o)}>Mark paid</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {orders && !shown.length && <div className="empty">No orders here.</div>}
        </div>
      </div>
      {paying && (
        <div className="modal-bg" onClick={() => setPaying(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={markPaid}>
            <h2>Confirm payment · {paying.number}</h2>
            <p className="small">{paying.tenant?.name} · {rupees(paying.totalPaise)}. Licence lines switch the plan, add the licences and extend validity by the billing cycle.</p>
            <div className="field"><label>Payment reference (UTR / UPI / receipt no.)</label><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} required minLength={2} autoFocus /></div>
            <div className="row end">
              <button type="button" className="btn ghost" onClick={() => setPaying(null)}>Cancel</button>
              <button className="btn">Mark paid</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

const istInput = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '');
const USAGE_LABELS: [string, string][] = [['active_users', 'Active users'], ['storage_mb', 'Storage (MB)'], ['calls', 'Calls'], ['call_minutes', 'Call minutes'], ['whatsapp_out', 'WhatsApp sent'], ['sms_out', 'SMS sent'], ['email_out', 'Emails sent']];

/** Extend a trial, change licences or plan by hand (audited, with a reason), and see this month's usage. */
function SubscriptionDialog({ t, plans, onClose, onDone }: { t: Tenant; plans: Plan[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ planCode: t.planCode, licences: String(t.licences ?? 1), endsOn: istInput(t.endsAt), reason: '' });
  const [usage, setUsage] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { platformApi<{ usage: Record<string, number> }>(`/platform/v1/tenants/${t.id}/usage`).then((r) => setUsage(r.usage)).catch(() => setUsage(null)); }, [t.id]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await platformApi(`/platform/v1/tenants/${t.id}/subscription`, { method: 'PATCH', body: { reason: f.reason, ...(f.planCode !== t.planCode ? { planCode: f.planCode } : {}), ...(Number(f.licences) !== t.licences ? { licences: Number(f.licences) } : {}), ...(f.endsOn && f.endsOn !== istInput(t.endsAt) ? { endsOn: f.endsOn } : {}) } });
      onDone();
    } catch (x) { setError(x instanceof ApiError ? x.message : 'Failed'); }
  };
  return (
    <div className="modal-bg">
      <form className="modal" onSubmit={save}>
        <h2>{t.name}</h2>
        <p className="small muted" style={{ marginTop: -6 }}>{t.subscriptionStatus === 'trialing' ? 'On a free trial' : 'Paid subscription'} · {t.slug}</p>
        {usage && <div className="att-totals" style={{ marginTop: 0, marginBottom: 14 }}>{USAGE_LABELS.map(([k, l]) => <div key={k}><span className="muted small">{l}</span><b>{(usage[k] ?? 0).toLocaleString('en-IN')}</b></div>)}</div>}
        <div className="grid cols-2">
          <div className="field"><label htmlFor="sd-p">Plan</label><select id="sd-p" className="input" value={f.planCode} onChange={(e) => setF({ ...f, planCode: e.target.value })}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></div>
          <div className="field"><label htmlFor="sd-l">User licences</label><input id="sd-l" className="input" type="number" min={1} required value={f.licences} onChange={(e) => setF({ ...f, licences: e.target.value })} /></div>
          <div className="field"><label htmlFor="sd-e">{t.subscriptionStatus === 'trialing' ? 'Trial ends on' : 'Valid till'}</label><input id="sd-e" className="input" type="date" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></div>
        </div>
        <div className="field"><label htmlFor="sd-r">Reason (kept in the audit log)</label><input id="sd-r" className="input" required minLength={3} maxLength={200} placeholder="e.g. Extended trial after demo call" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></div>
        {error && <div className="error">{error}</div>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Go back</button><button className="btn">Save</button></div>
      </form>
    </div>
  );
}

interface SignupCfg { signupEnabled: boolean; trialDays: number; trialPlanCode: string; trialLicences: number; graceDays: number }
function SignupSettings({ plans }: { plans: Plan[] }) {
  const [f, setF] = useState<SignupCfg | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  useEffect(() => { platformApi<SignupCfg>('/platform/v1/settings').then(setF).catch((e) => setMsg({ type: 'error', text: e.message })); }, []);
  if (!f) return msg ? <div className={msg.type}>{msg.text}</div> : null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { signupEnabled, trialDays, trialPlanCode, trialLicences, graceDays } = f;
      await platformApi('/platform/v1/settings', { method: 'PUT', body: { signupEnabled, trialDays, trialPlanCode, trialLicences, graceDays } });
      setMsg({ type: 'notice', text: 'Saved.' });
    } catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
  };
  return (
    <form className="card" style={{ maxWidth: 640 }} onSubmit={save}>
      <h2>Signup and trials</h2>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <label className="row small" style={{ gap: 8, marginBottom: 14 }}><input type="checkbox" checked={f.signupEnabled} onChange={(e) => setF({ ...f, signupEnabled: e.target.checked })} />Anyone can start a free trial at /signup</label>
      <div className="grid cols-2">
        <div className="field"><label htmlFor="ss-d">Trial length (days)</label><input id="ss-d" className="input" type="number" min={1} max={90} required value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: Number(e.target.value) })} /></div>
        <div className="field"><label htmlFor="ss-l">Users on a trial</label><input id="ss-l" className="input" type="number" min={1} max={100} required value={f.trialLicences} onChange={(e) => setF({ ...f, trialLicences: Number(e.target.value) })} /></div>
        <div className="field"><label htmlFor="ss-p">Trial plan</label><select id="ss-p" className="input" value={f.trialPlanCode} onChange={(e) => setF({ ...f, trialPlanCode: e.target.value })}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></div>
        <div className="field"><label htmlFor="ss-g">Grace days after the end</label><input id="ss-g" className="input" type="number" min={0} max={60} required value={f.graceDays} onChange={(e) => setF({ ...f, graceDays: Number(e.target.value) })} /></div>
      </div>
      <p className="small muted">Admins get reminders 7, 3 and 1 day before a trial or paid period ends, when it ends, and when the account pauses. A paused account can still sign in and pay; nothing is deleted.</p>
      <button className="btn">Save</button>
    </form>
  );
}

interface KeyRun { id: string; keyId: string; status: string; startedAt: string; finishedAt: string | null; values: number; files: number; skipped: number; error: string | null }
interface KeyStatus { keyId: string; oldKeys: number; lookupKeySet: boolean; columns: number; pending: number; where: { column: string; count: number }[]; runs: KeyRun[] }

/** Encryption key rotation (6.9): after the server's ENCRYPTION_KEY is changed, move every stored secret and file to it. */
function KeyRotation() {
  const [s, setS] = useState<KeyStatus | null>(null);
  const [msg, setMsg] = useState<{ type: string; text: string } | null>(null);
  const load = () => platformApi<KeyStatus>('/platform/v1/keys').then(setS).catch((e) => setMsg({ type: 'error', text: e.message }));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (s?.runs[0]?.status === 'running') { const t = setTimeout(load, 2000); return () => clearTimeout(t); } return undefined; }, [s]);
  const run = async () => {
    if (!window.confirm('Re-encrypt every stored secret and file with the current key? It runs in the background.')) return;
    try { await platformApi('/platform/v1/keys/reencrypt', { method: 'POST' }); setMsg({ type: 'notice', text: 'Started.' }); load(); } catch (e) { setMsg({ type: 'error', text: (e as Error).message }); }
  };
  return (
    <div className="card" style={{ maxWidth: 640, marginTop: 16 }}>
      <h2>Encryption key</h2>
      <p className="small muted" style={{ marginTop: -6 }}>Secrets (2FA, connector tokens, PAN, bank details) and stored files are encrypted with the server&apos;s key. To change it: put the current key in LOOKUP_HASH_KEY (first time only) and ENCRYPTION_KEYS_OLD, set a new ENCRYPTION_KEY, restart, then re-encrypt here. Remove the old key only when nothing is left on it.</p>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {s && (
        <>
          <p className="small">Current key: <code>{s.keyId}</code> · old keys kept: {s.oldKeys} · lookup key {s.lookupKeySet ? 'set' : 'not set'} · values still on an old key: <b>{s.pending}</b></p>
          {s.where.length > 0 && <p className="small muted">{s.where.map((w) => `${w.column} (${w.count})`).join(', ')}</p>}
          <button type="button" className="btn" disabled={s.runs[0]?.status === 'running'} onClick={run}>Re-encrypt with the current key</button>
          {s.runs.length > 0 && (
            <table className="table" style={{ marginTop: 10 }}>
              <thead><tr><th>Started</th><th>Key</th><th>Status</th><th>Values</th><th>Files</th><th>Unreadable</th></tr></thead>
              <tbody>{s.runs.map((r) => <tr key={r.id}><td className="small">{new Date(r.startedAt).toLocaleString('en-IN')}</td><td><code>{r.keyId}</code></td><td>{r.status}{r.error ? `: ${r.error}` : ''}</td><td>{r.values}</td><td>{r.files}</td><td>{r.skipped}</td></tr>)}</tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
