'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, apiUpload, ApiError, API_URL } from '@/lib/api';
import { useShell } from '@/components/AppShell';

type Opt = { value: string; label: string };
interface Settings {
  isEnabled: boolean; title: string; welcome: string | null; brandColor: string; supportEmail: string | null; supportPhone: string | null;
  showInvoices: boolean; showTickets: boolean; showAccess: boolean; showDocuments: boolean; smsTemplateId: string | null; ticketWorkspaceId: string | null; logoKey?: string | null;
}
interface Data { settings: Settings; url: string; activeSessions: number; smsTemplates: Opt[]; workspaces: Opt[] }

/** Customer portal settings: switch it on, brand it, choose what customers see and how codes are sent. */
export default function PortalSettingsPage() {
  const { me } = useShell();
  const [data, setData] = useState<Data | null>(null);
  const [f, setF] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [logoV, setLogoV] = useState(0);
  const load = useCallback(() => api<Data>('/api/v1/portal/settings').then((d) => { setData(d); setF(d.settings); }).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), []);
  useEffect(() => { load(); }, [load]);
  if (!f || !data) return <><div className="page-head"><h1>Customer portal</h1></div>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setF({ ...f, [k]: v });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const { logoKey: _l, ...body } = f;
      await api('/api/v1/portal/settings', { method: 'PUT', body: { ...body, supportEmail: body.supportEmail || '', supportPhone: body.supportPhone || '', welcome: body.welcome || null } });
      setMsg({ type: 'notice', text: f.isEnabled ? 'Saved. The portal is on.' : 'Saved. The portal is off — customers cannot sign in.' });
      await load();
    } catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
    setBusy(false);
  };
  const saved = 'id' in data.settings; // the logo needs saved settings
  const logoUrl = `${API_URL}/portal/v1/${me.tenant.slug}/logo?v=${logoV}`;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customer portal</h1>
          <p className="muted small page-note">Customers sign in with a one-time code (no password) and see their invoices, receipts, support tickets, course and software access, and documents you share.</p>
        </div>
        {data.settings.isEnabled && <a className="btn outline" href={data.url} target="_blank" rel="noopener">Open portal</a>}
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <form className="card portal-admin" onSubmit={save}>
        <label className="row portal-switch"><input type="checkbox" checked={f.isEnabled} onChange={(e) => set('isEnabled', e.target.checked)} /> <b>Portal is on</b></label>
        <div className="field">
          <label>Link to share</label>
          <div className="row"><input className="input" readOnly value={data.url} aria-label="Portal link" onFocus={(e) => e.target.select()} /><button type="button" className="btn sm outline" onClick={() => navigator.clipboard?.writeText(data.url)}>Copy</button></div>
          <span className="small muted">{data.activeSessions} customer device(s) signed in now.</span>
        </div>
        <h3 className="form-sub">Look</h3>
        <div className="form-two">
          <div className="field"><label htmlFor="pt-title">Title</label><input id="pt-title" className="input" value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={2} maxLength={80} /></div>
          <div className="field"><label htmlFor="pt-color">Brand colour</label><div className="row"><input id="pt-color" type="color" value={f.brandColor} onChange={(e) => set('brandColor', e.target.value)} aria-label="Brand colour" /><input className="input" value={f.brandColor} onChange={(e) => set('brandColor', e.target.value)} maxLength={7} aria-label="Brand colour code" /></div></div>
        </div>
        <div className="field"><label htmlFor="pt-welcome">Welcome text (optional)</label><textarea id="pt-welcome" className="input" rows={2} value={f.welcome ?? ''} onChange={(e) => set('welcome', e.target.value)} maxLength={500} placeholder="Shown on the sign-in page" /></div>
        <div className="field">
          <label>Logo</label>
          <div className="row">
            {data.settings.logoKey && data.settings.isEnabled && <img decoding="async" src={logoUrl} alt="Logo" onError={(e) => { e.currentTarget.style.display = 'none'; }} style={{ height: 40, maxWidth: 160, objectFit: 'contain', border: '1px solid var(--line)', borderRadius: 8, padding: 4, background: '#fff' }} />}
            <label className={`btn sm outline ${saved ? '' : 'disabled'}`}>{data.settings.logoKey ? 'Change logo' : 'Add logo'}<input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={async (e) => {
              const file = e.target.files?.[0]; e.target.value = '';
              if (!file) return;
              try { await apiUpload('/api/v1/portal/logo', file); setLogoV(Date.now()); setMsg({ type: 'notice', text: 'Logo saved.' }); load(); } catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
            }} /></label>
            {data.settings.logoKey && <button type="button" className="btn sm ghost" onClick={async () => { await api('/api/v1/portal/logo', { method: 'DELETE' }); load(); }}>Remove</button>}
          </div>
          <span className="small muted">JPG, PNG or WebP under 1 MB. Save the settings once before adding a logo.</span>
        </div>
        <div className="form-two">
          <div className="field"><label htmlFor="pt-email">Support email (optional)</label><input id="pt-email" className="input" type="email" value={f.supportEmail ?? ''} onChange={(e) => set('supportEmail', e.target.value)} maxLength={160} /></div>
          <div className="field"><label htmlFor="pt-phone">Support phone (optional)</label><input id="pt-phone" className="input" value={f.supportPhone ?? ''} onChange={(e) => set('supportPhone', e.target.value)} maxLength={20} /></div>
        </div>
        <h3 className="form-sub">What customers see</h3>
        <div className="portal-checks">
          {([['showInvoices', 'Invoices, receipts and Pay now'], ['showTickets', 'Support tickets (raise and reply)'], ['showAccess', 'Course and software access (with licence keys)'], ['showDocuments', 'Documents you share']] as [keyof Settings, string][]).map(([k, l]) => (
            <label key={k} className="row small"><input type="checkbox" checked={!!f[k]} onChange={(e) => set(k, e.target.checked as never)} /> {l}</label>
          ))}
        </div>
        {f.showTickets && data.workspaces.length > 1 && (
          <div className="field"><label htmlFor="pt-ws">New tickets from customers without a lead go to</label><select id="pt-ws" className="input" value={f.ticketWorkspaceId ?? ''} onChange={(e) => set('ticketWorkspaceId', e.target.value || null)}><option value="">— the customer must have a lead —</option>{data.workspaces.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select><span className="small muted">Otherwise a ticket goes to the business line of the customer’s latest lead (or the one they pick).</span></div>
        )}
        <h3 className="form-sub">Sign-in codes</h3>
        <p className="small muted" style={{ marginTop: -4 }}>Codes go to the customer’s email. To also send them by SMS when a customer types their mobile number, choose a DLT-approved SMS template with exactly one {'{#var#}'} for the code.</p>
        <div className="field"><label htmlFor="pt-sms">SMS template for codes</label><select id="pt-sms" className="input" value={f.smsTemplateId ?? ''} onChange={(e) => set('smsTemplateId', e.target.value || null)}><option value="">Email only</option>{data.smsTemplates.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>{!data.smsTemplates.length && <span className="small muted">No SMS template with one {'{#var#}'} yet (SMS & Email → Templates).</span>}</div>
        <div className="row end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </>
  );
}
