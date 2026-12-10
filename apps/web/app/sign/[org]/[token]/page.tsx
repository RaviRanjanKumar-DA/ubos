'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { API_URL } from '@/lib/api';
import { Certificate, ContractText, SignatureBlock, type CertEvent, type DocSigner } from '@/components/contracts/ContractDoc';

interface View {
  organization: string; number: string; title: string; body: string; bodyHash: string | null; status: string; expired: boolean; completedAt: string | null;
  me: { id: string; name: string; email: string; status: string; canSign: boolean }; signers: DocSigner[]; certificate: CertEvent[] | null;
}

/** Public page where one signer reads and signs a contract (email OTP + drawn or typed signature). */
export default function SignPage() {
  const { org, token } = useParams<{ org: string; token: string }>();
  const base = `${API_URL}/sign/v1/${encodeURIComponent(org)}/${encodeURIComponent(token)}`;
  const [v, setV] = useState<View | null>(null);
  const [gone, setGone] = useState('');
  const load = useCallback(() => fetch(base).then(async (r) => {
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return setGone(b.message ?? 'This link is not valid.');
    setV(b as View);
  }).catch(() => setGone('This page could not be loaded. Please try again.')), [base]);
  useEffect(() => { load(); }, [load]);

  if (gone) return <div className="ct-shell"><div className="ct-paper ct-center"><h1>Link not available</h1><p className="muted">{gone}</p></div></div>;
  if (!v) return <div className="ct-shell"><div className="ct-center muted">Loading…</div></div>;
  const done = v.status === 'signed';
  return (
    <div className="ct-shell">
      <div className="ct-top no-print">
        <div><b>{v.organization}</b><div className="small muted">{v.number} · {v.title}</div></div>
        {done && <button className="btn sm" onClick={() => window.print()}>Print / Save as PDF</button>}
      </div>
      {v.status === 'voided' && <div className="error ct-banner">The sender cancelled this contract.</div>}
      {v.status === 'declined' && <div className="error ct-banner">This contract was declined.</div>}
      {v.expired && <div className="error ct-banner">This signing link has expired. Ask {v.organization} for a new one.</div>}
      {done && <div className="notice ct-banner">Signed by everyone. Keep this page or save it as PDF — it includes the audit certificate.</div>}
      {!done && v.me.status === 'signed' && <div className="notice ct-banner">Thank you, you have signed. You will get an email when everyone has signed.</div>}
      <div className="ct-paper">
        <ContractText body={v.body} />
        <SignatureBlock signers={v.signers} />
        {done && v.certificate && <Certificate number={v.number} bodyHash={v.bodyHash} events={v.certificate} />}
      </div>
      {v.me.canSign && <SignPanel base={base} me={v.me} onDone={load} />}
      {!v.me.canSign && v.status === 'sent' && v.me.status !== 'signed' && !v.expired && <div className="notice ct-banner">Someone signs before you. You will get an email when it is your turn.</div>}
    </div>
  );
}

function SignPanel({ base, me, onDone }: { base: string; me: View['me']; onDone: () => void }) {
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'drawn' | 'typed'>('drawn');
  const [typed, setTyped] = useState(me.name);
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c || mode !== 'drawn') return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio; c.height = c.offsetHeight * ratio;
    const g = c.getContext('2d')!;
    g.scale(ratio, ratio); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#1b1740';
    let down = false;
    const at = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const start = (e: PointerEvent) => { down = true; c.setPointerCapture(e.pointerId); const [x, y] = at(e); g.beginPath(); g.moveTo(x, y); };
    const move = (e: PointerEvent) => { if (!down) return; const [x, y] = at(e); g.lineTo(x, y); g.stroke(); drawn.current = true; };
    const end = () => { down = false; };
    c.addEventListener('pointerdown', start); c.addEventListener('pointermove', move); c.addEventListener('pointerup', end); c.addEventListener('pointerleave', end);
    return () => { c.removeEventListener('pointerdown', start); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', end); c.removeEventListener('pointerleave', end); };
  }, [mode]);

  const clear = () => { const c = canvas.current; if (!c) return; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); drawn.current = false; };
  const post = async (path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.message ?? 'Something went wrong');
    return b;
  };
  const getCode = async () => { setBusy(true); setErr(''); try { const r = await post('/code'); setSentTo(r.sentTo); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const sign = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (mode === 'drawn' && !drawn.current) return setErr('Draw your signature in the box');
    setBusy(true);
    try {
      await post('/sign', { code, signatureType: mode, agree, ...(mode === 'drawn' ? { image: canvas.current!.toDataURL('image/png') } : { typedName: typed }) });
      onDone();
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  const decline = async () => { setBusy(true); setErr(''); try { await post('/decline', { reason }); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); } };

  return (
    <form className="ct-paper ct-sign no-print" onSubmit={sign}>
      <h2>Sign as {me.name}</h2>
      {err && <div className="error">{err}</div>}
      <div className="seg" role="tablist" aria-label="Signature type">
        <button type="button" role="tab" aria-selected={mode === 'drawn'} className={`seg-btn ${mode === 'drawn' ? 'on' : ''}`} onClick={() => setMode('drawn')}>Draw</button>
        <button type="button" role="tab" aria-selected={mode === 'typed'} className={`seg-btn ${mode === 'typed' ? 'on' : ''}`} onClick={() => setMode('typed')}>Type</button>
      </div>
      {mode === 'drawn' ? (
        <div className="ct-pad-wrap">
          <canvas ref={canvas} className="ct-pad" aria-label="Draw your signature here" />
          <button type="button" className="btn sm ghost" onClick={clear}>Clear</button>
        </div>
      ) : (
        <div className="field"><label htmlFor="ct-typed">Your full name</label><input id="ct-typed" className="input ct-typed-input" value={typed} onChange={(e) => setTyped(e.target.value)} required minLength={2} maxLength={120} /><span className="ct-typed ct-typed-preview">{typed}</span></div>
      )}
      <label className="row small ct-agree"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this document and agree to sign it electronically.</label>
      {!sentTo ? (
        <button type="button" className="btn" disabled={busy} onClick={getCode}>{busy ? 'Sending…' : `Email me a code (${me.email})`}</button>
      ) : (
        <>
          <p className="small">We sent a 6-digit code to <b>{sentTo}</b>. <button type="button" className="link-btn" onClick={getCode} disabled={busy}>Send again</button></p>
          <div className="field"><label htmlFor="ct-code">Code</label><input id="ct-code" className="input ct-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></div>
          <button className="btn" disabled={busy || code.length !== 6 || !agree}>{busy ? 'Signing…' : 'Sign'}</button>
        </>
      )}
      <div className="ct-decline">
        {!declining ? <button type="button" className="link-btn small" onClick={() => setDeclining(true)}>Decline to sign</button> : (
          <div className="field"><label htmlFor="ct-reason">Why are you declining?</label><textarea id="ct-reason" className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            <div className="row"><button type="button" className="btn sm ghost" onClick={() => setDeclining(false)}>Back</button><button type="button" className="btn sm danger" disabled={busy || reason.trim().length < 3} onClick={decline}>Decline</button></div></div>
        )}
      </div>
    </form>
  );
}
