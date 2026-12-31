'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError, session } from '@/lib/api';

/** The page to open after signing in: only pages of the app itself. */
const appPage = (to: string | null) => (to && /^\/(app|print)\/[^\\]*$/.test(to) ? to : '/app/dashboard');

/**
 * Landing page after "Continue with Google / Microsoft", and where the phone app opens the website's pages
 * (`to`: the page, `ws`: the business line). The session cookie is already set.
 */
function Callback() {
  const router = useRouter();
  const params = useSearchParams();
  const [mfaToken, setMfaToken] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const org = params.get('org') ?? '';
  const to = params.get('to');
  const ws = params.get('ws') || null;

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const token = fragment.get('mfa');
    history.replaceState(null, '', window.location.pathname + window.location.search); // drop the token from the address bar
    if (token) setMfaToken(token);
    else {
      // An old link from the website (/moved): what is already chosen here is newer.
      if (!(params.get('moved') && session.get())) session.set({ tenant: org, workspaceId: ws });
      router.replace(appPage(to));
    }
  }, [org, to, ws, params, router]);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const r = await api<{ mustChangePassword?: boolean }>('/api/v1/auth/2fa/verify', { method: 'POST', tenant: org, body: { mfaToken, code } });
      session.set({ tenant: org, workspaceId: null });
      router.replace(r.mustChangePassword ? '/app/security?reason=password' : '/app/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed');
    }
  }

  if (!mfaToken) return <p className="muted">Signing you in…</p>;
  return (
    <form className="card" onSubmit={verify} style={{ maxWidth: 380, width: '100%' }}>
      <h2>Two-factor verification</h2>
      {error && <div className="error">{error}</div>}
      <div className="field">
        <label htmlFor="mfa">Authenticator code</label>
        <input id="mfa" className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus />
      </div>
      <button className="btn" style={{ width: '100%', justifyContent: 'center' }}>Verify</button>
    </form>
  );
}

export default function CallbackPage() {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <Suspense fallback={null}>
        <Callback />
      </Suspense>
    </div>
  );
}
