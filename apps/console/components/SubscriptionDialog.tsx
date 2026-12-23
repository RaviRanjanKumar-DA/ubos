'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import type { Plan, Tenant } from '../lib/tenants';

const istInput = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '');
const USAGE_LABELS: [string, string][] = [['active_users', 'Active users'], ['storage_mb', 'Storage (MB)'], ['calls', 'Calls'], ['call_minutes', 'Call minutes'], ['whatsapp_out', 'WhatsApp sent'], ['sms_out', 'SMS sent'], ['email_out', 'Emails sent']];

/** Extend a trial, change licences or plan by hand (audited, with a reason), and see this month's usage. */
export function SubscriptionDialog({ t, plans, onClose, onDone }: { t: Tenant; plans: Plan[]; onClose: () => void; onDone: () => void }) {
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
