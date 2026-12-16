'use client';

import { Suspense, useEffect, useState } from 'react';
import { AuthAside } from '@/components/AuthAside';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, API_URL, ApiError, LOGIN_ERRORS, session } from '@/lib/api';
import { deviceLanguage, language, setLanguage, t } from '@/lib/i18n';
import { consoleUrl } from '@/lib/console-url';

type Step = 'org' | 'signin' | 'code' | 'mfa';
type LoginResponse = { mfaRequired: boolean; mfaToken?: string; mustChangePassword?: boolean };

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
function MicrosoftLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 23 23" aria-hidden="true">
      <path fill="#f35325" d="M1 1h10v10H1z" /><path fill="#81bc06" d="M12 1h10v10H12z" />
      <path fill="#05a6f0" d="M1 12h10v10H1z" /><path fill="#ffba08" d="M12 12h10v10H12z" />
    </svg>
  );
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<Step>('org');
  const [org, setOrg] = useState('');
  const [orgName, setOrgName] = useState('');
  const [methods, setMethods] = useState<string[]>([]);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [channel, setChannel] = useState<'email' | 'whatsapp' | 'sms'>('email');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // 6.2: the sign-in page follows the language last used on this device, with a quick switch.
  const [, setLang] = useState('en');
  useEffect(() => { const l = deviceLanguage(); setLanguage(l); setLang(l); }, []);
  const switchLang = (l: string) => { setLanguage(l); setLang(l); };

  useEffect(() => {
    const err = params.get('error');
    if (err) setError(LOGIN_ERRORS[err] ?? t('Sign-in failed. Please try again.'));
    const o = params.get('org') ?? session.lastOrg();
    if (o) {
      setOrg(o);
      if (params.get('org')) loadMethods(o);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(fn: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Cannot reach the server'));
    } finally {
      setBusy(false);
    }
  }

  function loadMethods(slug = org) {
    return run(async () => {
      const o = slug.trim().toLowerCase();
      const r = await api<{ organization: string; methods: string[] }>('/api/v1/auth/methods', { tenant: o });
      setOrg(o);
      setOrgName(r.organization);
      setMethods(r.methods);
      setStep('signin');
    });
  }

  function done(r: LoginResponse) {
    if (r.mfaRequired && r.mfaToken) {
      setMfaToken(r.mfaToken);
      setCode('');
      setStep('mfa');
      return;
    }
    session.set({ tenant: org, workspaceId: null });
    // After signing in from an AI assistant's approval page, go back there (only that page: no open redirects).
    const next = params.get('next');
    const back = next && /^\/oauth\/consent\?request=[0-9a-f-]{36}(&org=[a-z0-9-]{2,60})?$/.test(next) ? next : null;
    router.push(r.mustChangePassword ? '/app/security?reason=password' : back ?? '/app/dashboard');
  }

  const passwordLogin = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => done(await api<LoginResponse>('/api/v1/auth/login', { method: 'POST', tenant: org, body: { identifier, password } })));
  };
  const requestCode = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = channel !== 'email'
        ? await api<{ message: string }>(`/api/v1/auth/${channel}-code/request`, { method: 'POST', tenant: org, body: { mobile } })
        : await api<{ message: string }>('/api/v1/auth/email-code/request', { method: 'POST', tenant: org, body: { email } });
      setNotice(r.message);
      setCode('');
    });
  };
  const verifyCode = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => done(channel !== 'email'
      ? await api<LoginResponse>(`/api/v1/auth/${channel}-code/verify`, { method: 'POST', tenant: org, body: { mobile, code } })
      : await api<LoginResponse>('/api/v1/auth/email-code/verify', { method: 'POST', tenant: org, body: { email, code } })));
  };
  const verifyMfa = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => done(await api<LoginResponse>('/api/v1/auth/2fa/verify', { method: 'POST', tenant: org, body: { mfaToken, code } })));
  };
  const sso = (provider: 'google' | 'microsoft') => {
    window.location.href = `${API_URL}/oauth/${provider}/start?tenant=${encodeURIComponent(org)}`;
  };

  const full = { width: '100%', justifyContent: 'center' } as const;
  // No self-service reset: offer the email code where the organization allows it, otherwise point to the admin.
  const forgot = () => {
    setError('');
    if (methods.includes('email_code')) { setChannel('email'); setStep('code'); setNotice(''); return; }
    if (methods.includes('whatsapp_code')) { setChannel('whatsapp'); setStep('code'); setNotice(''); return; }
    if (methods.includes('sms_code')) { setChannel('sms'); setStep('code'); setNotice(''); return; }
    setNotice(t('Ask your organization admin to reset your password (Users → Reset password). You will get a temporary password to change after signing in.'));
  };

  return (
    <div className="card auth-card">
      <div className="auth-lang" role="group" aria-label="Language">{[['en', 'English'], ['hi', 'हिन्दी']].map(([c, n]) => <button key={c} type="button" className={`chip ${language() === c ? 'on' : ''}`} aria-pressed={language() === c} onClick={() => switchLang(c)} lang={c}>{n}</button>)}</div>
      <h2 className="auth-title">{t('Login to UBOS')}</h2>
      {error && <div className="error">{error}</div>}
      {notice && step === 'signin' && <div className="notice">{notice}</div>}

      {step === 'org' && (
        <form onSubmit={(e) => { e.preventDefault(); loadMethods(); }}>
          <div className="field">
            <label htmlFor="org" className="sr-only">{t('Organization code')}</label>
            <input id="org" className="input" value={org} onChange={(e) => setOrg(e.target.value)} placeholder={t('Organization code (e.g. mycompany)')} required autoFocus />
          </div>
          <button className="btn" style={full} disabled={busy}>{busy ? t('Checking…') : t('Continue')}</button>
        </form>
      )}

      {step === 'signin' && (
        <>
          <p className="auth-org"><b>{orgName}</b> <span className="muted">· {org} · <a href="#" onClick={(e) => { e.preventDefault(); setStep('org'); setError(''); setNotice(''); }}>{t('change')}</a></span></p>
          {methods.includes('password') && (
            <form onSubmit={passwordLogin}>
              <div className="field">
                <label htmlFor="id" className="sr-only">{t('Email, username or mobile')}</label>
                <input id="id" className="input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={t('Email, username or mobile')} autoComplete="username" required autoFocus />
              </div>
              <div className="auth-forgot"><a href="#" onClick={(e) => { e.preventDefault(); forgot(); }}>{t('Forgot password?')}</a></div>
              <div className="field">
                <label htmlFor="pw" className="sr-only">{t('Password')}</label>
                <input id="pw" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('Enter your password')} autoComplete="current-password" required />
              </div>
              <button className="btn auth-go" style={full} disabled={busy}>{busy ? t('Signing in…') : t('Login')}</button>
              <p className="auth-terms">By signing in you agree to the UBOS <a href="/legal/terms" target="_blank" rel="noreferrer">Terms of Service</a> and <a href="/legal/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</p>
            </form>
          )}
          {(methods.includes('google') || methods.includes('microsoft') || (methods.includes('email_code') && methods.includes('password'))) && <div className="auth-or"><span>{t('or')}</span></div>}
          {(methods.includes('google') || methods.includes('microsoft')) && (
            <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
              {methods.includes('google') && (
                <button type="button" className="btn outline" style={{ ...full, color: 'var(--ink)' }} onClick={() => sso('google')}>
                  <GoogleLogo /> {t('Continue with Google')}
                </button>
              )}
              {methods.includes('microsoft') && (
                <button type="button" className="btn outline" style={{ ...full, color: 'var(--ink)' }} onClick={() => sso('microsoft')}>
                  <MicrosoftLogo /> {t('Continue with Microsoft')}
                </button>
              )}
            </div>
          )}

          {methods.includes('email_code') && (
            <button type="button" className="btn ghost" style={{ ...full, marginTop: 8 }} onClick={() => { setChannel('email'); setStep('code'); setNotice(''); setError(''); }}>
              {t('Email me a sign-in code instead')}
            </button>
          )}
          {methods.includes('whatsapp_code') && (
            <button type="button" className="btn ghost" style={{ ...full, marginTop: 8 }} onClick={() => { setChannel('whatsapp'); setStep('code'); setNotice(''); setError(''); }}>
              {t('Send me a code on WhatsApp')}
            </button>
          )}
          {methods.includes('sms_code') && (
            <button type="button" className="btn ghost" style={{ ...full, marginTop: 8 }} onClick={() => { setChannel('sms'); setStep('code'); setNotice(''); setError(''); }}>
              {t('Send me a code by SMS')}
            </button>
          )}
        </>
      )}

      {step === 'code' && (
        <>
          <h2>{channel === 'whatsapp' ? t('Sign in with a WhatsApp code') : channel === 'sms' ? t('Sign in with an SMS code') : t('Sign in with an email code')}</h2>
          {notice && <div className="notice">{notice}</div>}
          <form onSubmit={notice ? verifyCode : requestCode}>
            {channel !== 'email' ? (
              <div className="field">
                <label htmlFor="mo">{t('Mobile number on your UBOS account')}</label>
                <input id="mo" className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" maxLength={20} value={mobile} onChange={(e) => setMobile(e.target.value)} required autoFocus={!notice} />
              </div>
            ) : (
              <div className="field">
                <label htmlFor="em">{t('Work email')}</label>
                <input id="em" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus={!notice} />
              </div>
            )}
            {notice && (
              <div className="field">
                <label htmlFor="cd">{t('6-digit code')}</label>
                <input id="cd" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus />
              </div>
            )}
            <button className="btn" style={full} disabled={busy}>{notice ? t('Verify and sign in') : t('Send code')}</button>
          </form>
          <button type="button" className="btn ghost" style={{ ...full, marginTop: 8 }} onClick={() => setStep('signin')}>{t('Back')}</button>
        </>
      )}

      {step === 'mfa' && (
        <form onSubmit={verifyMfa}>
          <h2>{t('Two-factor verification')}</h2>
          <p className="small muted">{t('Enter the 6-digit code from your authenticator app.')}</p>
          <div className="field">
            <label htmlFor="mfa">{t('Authenticator code')}</label>
            <input id="mfa" className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus />
          </div>
          <button className="btn" style={full} disabled={busy}>{t('Verify')}</button>
        </form>
      )}

      <div className="auth-new">
        <p className="muted">{t('New to UBOS?')}</p>
        <a className="btn" href="/signup">{t('Start a free trial')}</a>
        <p className="small muted">Platform staff? <a href={consoleUrl('/login')}>Open the Platform Console</a></p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="auth">
      <AuthAside />
      <div className="form">
        <div style={{ width: '100%', maxWidth: 500 }}>
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
