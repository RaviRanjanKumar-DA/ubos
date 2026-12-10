'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Certificate, ContractText, SignatureBlock, type CertEvent, type DocSigner } from '@/components/contracts/ContractDoc';

interface C { id: string; number: string; title: string; body: string; bodyHash: string | null; status: string; organization: string; signers: DocSigner[]; events: CertEvent[] }

/** Printable contract with signatures and the audit certificate (browser "Save as PDF"). */
export default function ContractPrint() {
  const { id } = useParams<{ id: string }>();
  const [c, setC] = useState<C | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<C>(`/api/v1/contracts/${id}`).then(setC).catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not load the contract')); }, [id]);
  if (err) return <div className="error" style={{ margin: 24 }}>{err}</div>;
  if (!c) return <div className="muted" style={{ margin: 24 }}>Loading…</div>;
  return (
    <div className="ct-shell">
      <div className="ct-top no-print"><a className="btn ghost sm" href={`/app/contracts/${c.id}`}>Back</a><button className="btn sm" onClick={() => window.print()}>Print / Save as PDF</button></div>
      <div className="ct-paper">
        <div className="small muted" style={{ textAlign: 'right' }}>{c.organization} · {c.number}{c.status !== 'signed' ? ` · ${c.status.toUpperCase()}` : ''}</div>
        <ContractText body={c.body} />
        <SignatureBlock signers={c.signers} />
        <div className="ct-page-break" />
        <Certificate number={c.number} bodyHash={c.bodyHash} events={c.events} />
      </div>
    </div>
  );
}
