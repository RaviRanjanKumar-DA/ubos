'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import type { Plan } from '../lib/tenants';

interface SignupCfg { signupEnabled: boolean; trialDays: number; trialPlanCode: string; trialLicences: number; graceDays: number }
/** Settings → Signup & trials: who can start a trial, how long it runs and what happens after it. */
export function SignupSettings({ plans }: { plans: Plan[] }) {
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
    <form className="card" onSubmit={save}>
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
