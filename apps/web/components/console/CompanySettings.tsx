'use client';

import { useEffect, useState } from 'react';
import { GST_STATES } from '@ubos/shared';
import { ApiError, platformApi } from '@/lib/api';
import { Message } from '@/components/ui';

interface Settings {
  sellerName: string | null; sellerTradeName: string | null; sellerGstin: string | null; sellerStateCode: string | null; sellerAddress: string | null; sellerEmail: string | null;
  sellerPhone: string | null; sellerWebsite: string | null; sellerPan: string | null; sellerCin: string | null; invoicePrefix: string;
  bankName: string | null; bankAccountName: string | null; bankAccountNumber: string | null; bankIfsc: string | null; upiId: string | null; invoiceTerms: string | null;
  razorpayKeyId: string | null; hasRazorpaySecret: boolean; hasWebhookSecret: boolean; ownerDigestEnabled: boolean; ownerDigestDays: number;
}
const COMPANY = ['sellerName', 'sellerTradeName', 'sellerGstin', 'sellerStateCode', 'sellerAddress', 'sellerEmail', 'sellerPhone', 'sellerWebsite', 'sellerPan', 'sellerCin', 'invoicePrefix', 'bankName', 'bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId', 'invoiceTerms'] as const;
type Company = Record<(typeof COMPANY)[number], string>;
type Msg = { kind: 'error' | 'notice'; text: string } | null;
const errText = (x: unknown) => {
  const fe = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fe ? Object.values(fe).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed';
};

/** Settings → your company profile (on every UBOS invoice), online payment, and your daily licence reminder email. */
export function CompanySettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const load = () => platformApi<Settings>('/platform/v1/settings').then(setS).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  if (error) return <Message kind="error">{error}</Message>;
  if (!s) return null;
  return <><CompanyForm s={s} onSaved={setS} /><PaymentForm s={s} onSaved={setS} /><RemindersForm s={s} onSaved={setS} /></>;
}

function CompanyForm({ s, onSaved }: { s: Settings; onSaved: (s: Settings) => void }) {
  const [f, setF] = useState<Company>(() => Object.fromEntries(COMPANY.map((k) => [k, (s[k] as string | null) ?? ''])) as Company);
  const [msg, setMsg] = useState<Msg>(null);
  const set = (k: keyof Company, upper = false) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: upper ? e.target.value.toUpperCase() : e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { onSaved(await platformApi<Settings>('/platform/v1/settings/company', { method: 'PUT', body: f })); setMsg({ kind: 'notice', text: 'Saved. New invoices will use these details.' }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const input = (k: keyof Company, label: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}, upper = false) => (
    <div className="field"><label htmlFor={`co-${k}`}>{label}</label><input id={`co-${k}`} className="input" value={f[k]} onChange={set(k, upper)} {...p} /></div>
  );
  return (
    <form className="card" style={{ maxWidth: 760 }} onSubmit={save}>
      <h2>Company profile</h2>
      <p className="small muted" style={{ marginTop: -6 }}>Your company as the seller of UBOS licences. Printed on every new invoice; issued invoices keep the details they were made with.</p>
      <div className="grid gap-x-3 md:grid-cols-2">
        {input('sellerName', 'Legal name', { required: true, minLength: 2, maxLength: 160 })}
        {input('sellerTradeName', 'Brand / trade name (optional)', { maxLength: 160 })}
        <div className="field"><label htmlFor="co-g">GSTIN</label><input id="co-g" className="input" maxLength={15} value={f.sellerGstin} onChange={(e) => { const g = e.target.value.toUpperCase(); setF({ ...f, sellerGstin: g, sellerStateCode: g.length >= 2 && GST_STATES[g.slice(0, 2)] ? g.slice(0, 2) : f.sellerStateCode, sellerPan: g.length >= 12 && !f.sellerPan ? g.slice(2, 12) : f.sellerPan }); }} /></div>
        <div className="field"><label htmlFor="co-s">State</label><select id="co-s" className="input" required value={f.sellerStateCode} onChange={set('sellerStateCode')}><option value="">Choose</option>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
        {input('sellerPan', 'PAN', { maxLength: 10 }, true)}
        {input('sellerCin', 'CIN (companies only)', { maxLength: 21 }, true)}
        {input('sellerEmail', 'Billing email', { type: 'email', maxLength: 160 })}
        {input('sellerPhone', 'Phone', { maxLength: 20 })}
        {input('sellerWebsite', 'Website', { type: 'url', maxLength: 200, placeholder: 'https://ubos.in' })}
        <div className="field"><label htmlFor="co-p">Invoice prefix</label><input id="co-p" className="input" required maxLength={6} value={f.invoicePrefix} onChange={set('invoicePrefix', true)} /><span className="small muted">Numbers look like {f.invoicePrefix || 'UB'}/26-27/0001</span></div>
      </div>
      <div className="field"><label htmlFor="co-a">Registered address</label><textarea id="co-a" className="input" required minLength={5} maxLength={500} style={{ height: 70, paddingTop: 8 }} value={f.sellerAddress} onChange={set('sellerAddress')} /></div>
      <h3 className="mb-2 mt-2 text-base">Bank details for payments</h3>
      <p className="small muted" style={{ marginTop: -4 }}>Shown on invoices and to customers with an order waiting for payment.</p>
      <div className="grid gap-x-3 md:grid-cols-2">
        {input('bankAccountName', 'Account holder name', { maxLength: 160 })}
        {input('bankName', 'Bank and branch', { maxLength: 100 })}
        {input('bankAccountNumber', 'Account number', { inputMode: 'numeric', maxLength: 18 })}
        {input('bankIfsc', 'IFSC', { maxLength: 11 }, true)}
        {input('upiId', 'UPI ID', { maxLength: 100, placeholder: 'name@bank' })}
      </div>
      <div className="field"><label htmlFor="co-t">Invoice terms / note (optional)</label><textarea id="co-t" className="input" maxLength={1000} style={{ height: 60, paddingTop: 8 }} value={f.invoiceTerms} onChange={set('invoiceTerms')} placeholder="e.g. Subject to Patna jurisdiction. This is a computer-generated invoice." /></div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <button className="btn">Save company profile</button>
    </form>
  );
}

function PaymentForm({ s, onSaved }: { s: Settings; onSaved: (s: Settings) => void }) {
  const [f, setF] = useState({ razorpayKeyId: s.razorpayKeyId ?? '', razorpaySecret: '', razorpayWebhookSecret: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try {
      onSaved(await platformApi<Settings>('/platform/v1/settings/payment', { method: 'PUT', body: { razorpayKeyId: f.razorpayKeyId, ...(f.razorpaySecret ? { razorpaySecret: f.razorpaySecret } : {}), ...(f.razorpayWebhookSecret ? { razorpayWebhookSecret: f.razorpayWebhookSecret } : {}) } }));
      setF({ ...f, razorpaySecret: '', razorpayWebhookSecret: '' });
      setMsg({ kind: 'notice', text: 'Saved.' });
    } catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  return (
    <form className="card" style={{ maxWidth: 760, marginTop: 16 }} onSubmit={save}>
      <h2>Online payment (Razorpay)</h2>
      <p className="small muted" style={{ marginTop: -6 }}>With your Razorpay keys, customers can pay orders online and their licences start on their own. Secrets are never shown again after saving.</p>
      <div className="grid gap-x-3 md:grid-cols-3">
        <div className="field"><label htmlFor="pm-k">Key ID</label><input id="pm-k" className="input" maxLength={60} placeholder="rzp_live_…" value={f.razorpayKeyId} onChange={(e) => setF({ ...f, razorpayKeyId: e.target.value })} /></div>
        <div className="field"><label htmlFor="pm-s">Key secret</label><input id="pm-s" className="input" type="password" autoComplete="new-password" maxLength={200} placeholder={s.hasRazorpaySecret ? 'Saved; type to replace' : ''} value={f.razorpaySecret} onChange={(e) => setF({ ...f, razorpaySecret: e.target.value })} /></div>
        <div className="field"><label htmlFor="pm-w">Webhook secret</label><input id="pm-w" className="input" type="password" autoComplete="new-password" maxLength={200} placeholder={s.hasWebhookSecret ? 'Saved; type to replace' : ''} value={f.razorpayWebhookSecret} onChange={(e) => setF({ ...f, razorpayWebhookSecret: e.target.value })} /></div>
      </div>
      <p className="small muted">In Razorpay, add a webhook to <code>{'<API address>'}/public/v1/razorpay</code> for the payment link events (paid, expired, cancelled) with the same secret. Clearing the key ID turns online payment off.</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <button className="btn">Save</button>
    </form>
  );
}

function RemindersForm({ s, onSaved }: { s: Settings; onSaved: (s: Settings) => void }) {
  const [f, setF] = useState({ ownerDigestEnabled: s.ownerDigestEnabled, ownerDigestDays: s.ownerDigestDays });
  const [msg, setMsg] = useState<Msg>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { onSaved(await platformApi<Settings>('/platform/v1/settings/reminders', { method: 'PUT', body: f })); setMsg({ kind: 'notice', text: 'Saved.' }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const test = async () => {
    setMsg(null);
    try { const r = await platformApi<{ items: number }>('/platform/v1/reminders/digest', { method: 'POST' }); setMsg({ kind: 'notice', text: `Sent to your email (${r.items} ${r.items === 1 ? 'licence' : 'licences'} on the list).` }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  return (
    <form className="card" style={{ maxWidth: 760, marginTop: 16 }} onSubmit={save}>
      <h2>Licence expiry reminders</h2>
      <p className="small muted" style={{ marginTop: -6 }}>Every morning (after 9 AM) console owners, admins and finance users get one email listing licences that end soon, those in grace days and those paused. Customers&apos; admins get their own reminders 7, 3 and 1 day before the end.</p>
      <label className="row small" style={{ gap: 8, marginBottom: 12 }}><input type="checkbox" checked={f.ownerDigestEnabled} onChange={(e) => setF({ ...f, ownerDigestEnabled: e.target.checked })} />Send me the daily reminder email</label>
      <div className="field" style={{ maxWidth: 260 }}><label htmlFor="rm-d">List licences ending within (days)</label><input id="rm-d" className="input" type="number" min={1} max={90} required value={f.ownerDigestDays} onChange={(e) => setF({ ...f, ownerDigestDays: Number(e.target.value) })} /></div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="row"><button className="btn">Save</button><button type="button" className="btn ghost" onClick={test}>Email me today&apos;s list now</button></div>
    </form>
  );
}
