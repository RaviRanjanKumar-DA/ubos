'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface Check { key: string; title: string; ok: boolean | null; weight: number; detail: string; fix?: string }
interface Centre { score: number; checks: Check[]; data: { region: string | null; encryption: string } }

/** Security centre (6.9): live checks of the organization's set-up, worst first, each with where to fix it. */
export default function SecurityCentrePage() {
  const [d, setD] = useState<Centre | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Centre>('/api/v1/security-centre', { noWorkspace: true }).then(setD).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed to load')); }, []);
  const order = (c: Check) => (c.ok === false ? 0 : c.ok === null ? 2 : 1) * 100 - c.weight;
  const tone = !d ? '' : d.score >= 85 ? 'ok' : d.score >= 60 ? 'warn' : 'bad';
  return (
    <>
      <div className="page-head"><div><h1>Security centre</h1><p className="small muted page-note">Live checks of how your organization uses UBOS. Fix the red ones first; each links to the page where it is set.</p></div></div>
      {err && <div className="error">{err}</div>}
      {!d && !err && <p className="muted">Checking…</p>}
      {d && (
        <>
          <div className="card sc-head">
            <div className={`sc-score ${tone}`} aria-label={`Score ${d.score} out of 100`}><b>{d.score}</b><span>/ 100</span></div>
            <div>
              <p><b>{d.checks.filter((c) => c.ok === false).length}</b> thing(s) to fix, <b>{d.checks.filter((c) => c.ok).length}</b> in good shape.</p>
              <p className="small muted">Encryption: {d.data.encryption}</p>
              <p className="small muted">Where your data is kept: {d.data.region ?? 'ask your UBOS provider (set DATA_REGION on the server).'}</p>
              <p className="small"><Link href="/app/compliance">ISO 27001 compliance register →</Link></p>
            </div>
          </div>
          <div className="card">
            <ul className="sc-list">
              {[...d.checks].sort((a, b) => order(a) - order(b)).map((c) => (
                <li key={c.key} className="sc-item">
                  <span className={`badge ${c.ok === false ? 'bad' : c.ok ? 'ok' : 'grey'}`}>{c.ok === false ? 'Fix' : c.ok ? 'OK' : 'Info'}</span>
                  <div className="sc-text"><b>{c.title}</b><span className="small muted">{c.detail}</span></div>
                  {c.fix && c.ok !== true && <Link className="btn outline sm" href={c.fix}>Open</Link>}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </>
  );
}
