'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import { Badge, Message } from '@ubos/ui/kit';
import { deviceName, istDateTime } from '../lib/owner';

interface Me { id: string; name: string; email: string; role: string; roleName: string; totpEnabled: boolean; twoFactorRequired: boolean }
interface Device { id: string; userAgent: string | null; ip: string | null; createdAt: string; lastUsedAt: string; current: boolean }
type Msg = { kind: 'error' | 'notice'; text: string } | null;
const errText = (x: unknown) => {
  const fe = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fe ? Object.values(fe).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed';
};

/** My profile: name and email, password, two-factor sign-in (authenticator app) and signed-in devices. */
export function OwnerProfile({ tab, onName }: { tab: string; onName: (name: string) => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => platformApi<Me>('/platform/v1/me').then((m) => { setMe(m); onName(m.name); }).catch((e) => setError(e.message)), [onName]);
  useEffect(() => { load(); }, [load]);
  if (error) return <Message kind="error">{error}</Message>;
  if (!me) return <p className="muted">Loading…</p>;
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      {tab === 'account' && <ProfileForm me={me} onSaved={load} />}
      {tab === 'security' && <><TwoFactor me={me} onChanged={load} /><PasswordForm /></>}
      {tab === 'devices' && <Devices />}
    </div>
  );
}

function ProfileForm({ me, onSaved }: { me: Me; onSaved: () => void }) {
  const [f, setF] = useState({ name: me.name, email: me.email, currentPassword: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const emailChanged = f.email.trim().toLowerCase() !== me.email;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { await platformApi('/platform/v1/me', { method: 'PATCH', body: { name: f.name, email: f.email, ...(emailChanged ? { currentPassword: f.currentPassword } : {}) } }); setF({ ...f, currentPassword: '' }); setMsg({ kind: 'notice', text: 'Saved.' }); onSaved(); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  return (
    <form className="card m-0" onSubmit={save}>
      <h2>Name and sign-in email</h2>
      <p className="small muted" style={{ marginTop: -6 }}>Role: {me.roleName}. This is how you sign in to the Platform Console.</p>
      <div className="grid gap-x-3 md:grid-cols-2">
        <div className="field"><label htmlFor="op-n">Name</label><input id="op-n" className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="op-e">Sign-in email</label><input id="op-e" className="input" type="email" required maxLength={160} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
      </div>
      {emailChanged && <div className="field" style={{ maxWidth: 360 }}><label htmlFor="op-p">Current password (needed to change the email)</label><input id="op-p" className="input" type="password" autoComplete="current-password" required value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></div>}
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <button className="btn">Save</button>
    </form>
  );
}

export function TwoFactor({ me, onChanged }: { me: Pick<Me, 'totpEnabled' | 'twoFactorRequired'>; onChanged: () => void }) {
  const [step, setStep] = useState<'idle' | 'password' | 'scan' | 'disable'>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [qr, setQr] = useState<{ qrDataUrl: string; secret: string } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const reset = () => { setStep('idle'); setPassword(''); setCode(''); setQr(null); };
  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { setQr(await platformApi('/platform/v1/me/2fa/setup', { method: 'POST', body: { currentPassword: password } })); setPassword(''); setStep('scan'); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const enable = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { await platformApi('/platform/v1/me/2fa/enable', { method: 'POST', body: { code } }); reset(); setMsg({ kind: 'notice', text: 'Two-factor sign-in is on. From now on you need a code from the app when you sign in.' }); onChanged(); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const disable = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { await platformApi('/platform/v1/me/2fa/disable', { method: 'POST', body: { currentPassword: password, code } }); reset(); setMsg({ kind: 'notice', text: 'Two-factor sign-in is off.' }); onChanged(); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  return (
    <section className="card m-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0">Two-factor sign-in (2FA)</h2>
        {me.totpEnabled ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Off</Badge>}
      </div>
      <p className="small muted">With 2FA, signing in needs your password and a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or similar). Strongly recommended for the owner account.</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {step === 'idle' && (me.totpEnabled
        ? me.twoFactorRequired ? <p className="small muted m-0">The owner of this console requires two-factor sign-in for you, so it stays on.</p> : <button className="btn outline" onClick={() => setStep('disable')}>Turn off 2FA</button>
        : <button className="btn" onClick={() => setStep('password')}>Turn on 2FA</button>)}
      {step === 'password' && (
        <form onSubmit={start} className="flex flex-wrap items-end gap-2">
          <div className="field m-0"><label htmlFor="tf-p">Your password</label><input id="tf-p" className="input" type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <button className="btn">Next</button><button type="button" className="btn ghost" onClick={reset}>Cancel</button>
        </form>
      )}
      {step === 'scan' && qr && (
        <form onSubmit={enable}>
          <ol className="small" style={{ paddingLeft: 18 }}>
            <li>Open the authenticator app on your phone and add an account by scanning this QR code.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <div className="flex flex-wrap items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.qrDataUrl} alt="QR code for the authenticator app" width={180} height={180} className="rounded border border-line bg-white p-1" />
            <div className="small">Can&apos;t scan? Enter this key by hand:<br /><code className="break-all">{qr.secret}</code></div>
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="field m-0"><label htmlFor="tf-c">6-digit code</label><input id="tf-c" className="input" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></div>
            <button className="btn">Turn on</button><button type="button" className="btn ghost" onClick={reset}>Cancel</button>
          </div>
        </form>
      )}
      {step === 'disable' && (
        <form onSubmit={disable} className="flex flex-wrap items-end gap-2">
          <div className="field m-0"><label htmlFor="td-p">Your password</label><input id="td-p" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <div className="field m-0"><label htmlFor="td-c">Code from the app</label><input id="td-c" className="input" inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></div>
          <button className="btn danger">Turn off</button><button type="button" className="btn ghost" onClick={reset}>Cancel</button>
        </form>
      )}
    </section>
  );
}

export function PasswordForm({ first = false, onChanged }: { first?: boolean; onChanged?: () => void }) {
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    if (f.newPassword !== f.confirm) return setMsg({ kind: 'error', text: 'The two new passwords do not match' });
    try { await platformApi('/platform/v1/me/password', { method: 'POST', body: { currentPassword: f.currentPassword, newPassword: f.newPassword } }); setF({ currentPassword: '', newPassword: '', confirm: '' }); setMsg({ kind: 'notice', text: 'Password changed. Other devices were signed out.' }); onChanged?.(); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  return (
    <form className="card m-0" onSubmit={save}>
      <h2>{first ? 'Choose your own password' : 'Change password'}</h2>
      <div className="grid gap-x-3 md:grid-cols-3">
        <div className="field"><label htmlFor="pw-c">{first ? 'First password you were given' : 'Current password'}</label><input id="pw-c" className="input" type="password" autoComplete="current-password" required value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></div>
        <div className="field"><label htmlFor="pw-n">New password</label><input id="pw-n" className="input" type="password" autoComplete="new-password" required minLength={10} value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} /></div>
        <div className="field"><label htmlFor="pw-r">Repeat new password</label><input id="pw-r" className="input" type="password" autoComplete="new-password" required minLength={10} value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></div>
      </div>
      <p className="small muted">At least 10 characters with letters and numbers.</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <button className="btn">Change password</button>
    </form>
  );
}

function Devices() {
  const [rows, setRows] = useState<Device[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = () => platformApi<Device[]>('/platform/v1/me/sessions').then(setRows).catch((e) => setMsg({ kind: 'error', text: e.message }));
  useEffect(() => { load(); }, []);
  const act = async (path: string) => { setMsg(null); try { await platformApi(path, { method: 'POST' }); load(); } catch (x) { setMsg({ kind: 'error', text: errText(x) }); } };
  return (
    <section className="card m-0">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="m-0">Signed-in devices</h2>{rows && rows.length > 1 && <button className="btn sm outline" onClick={() => act('/platform/v1/me/sessions/revoke-others')}>Sign out all other devices</button>}</div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <table className="table mt-2">
        <tbody>
          {rows?.map((d) => (
            <tr key={d.id}>
              <td>{deviceName(d.userAgent)} {d.current && <Badge tone="ok">This device</Badge>}<div className="small muted">{d.ip ?? '—'} · signed in {istDateTime(d.createdAt)}</div></td>
              <td className="small muted">last used {istDateTime(d.lastUsedAt)}</td>
              <td className="text-right">{!d.current && <button className="btn sm ghost" onClick={() => act(`/platform/v1/me/sessions/${d.id}/revoke`)}>Sign out</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
