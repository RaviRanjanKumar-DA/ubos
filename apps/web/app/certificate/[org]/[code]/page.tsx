'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import type { CertificateLook } from '@ubos/shared';
import { API_URL } from '@/lib/api';
import { CertificateSheet } from '@/components/certificates/CertificateSheet';
import { Button, Card } from '@/components/ui';

type View = { status: 'revoked'; organization: string; number: string } | { status: 'valid'; organization: string; number: string; code: string; name: string; course: string; issuedOn: string; look: CertificateLook; hasLogo: boolean; url: string; qrSvg: string };

/** What a certificate's QR code opens: whether it is real, and the certificate itself to print or save as PDF. */
export default function CertificatePage() {
  const { org, code } = useParams<{ org: string; code: string }>();
  const base = `${API_URL}/public/certificates/${encodeURIComponent(org)}`;
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    fetch(`${base}/${encodeURIComponent(code)}`).then(async (r) => { if (r.ok) setV(await r.json()); else setErr(r.status === 404 ? 'No certificate has this code. Check the letters and digits once more.' : 'This page could not be loaded. Please try again in a minute.'); }).catch(() => setErr('This page could not be loaded. Please try again in a minute.'));
  }, [base, code]);
  if (!v) return <main className="mx-auto max-w-md px-4 py-10"><Card>{err ? <p role="alert" className="m-0">{err}</p> : <p className="m-0 text-muted-foreground">Loading…</p>}</Card></main>;
  if (v.status === 'revoked') return <main className="mx-auto max-w-md px-4 py-10"><Card><div role="alert"><b className="text-bad">✕ Not valid</b><p className="mb-0">Certificate {v.number} was cancelled by {v.organization}.</p></div></Card></main>;
  return (
    <main className="mx-auto max-w-5xl px-4 py-6 print:max-w-none print:p-0">
      <style>{'@media print { @page { size: A4 landscape; margin: 0 } }'}</style>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p role="status" className="m-0 rounded-md bg-ok-bg px-3 py-2 text-sm text-ok"><b>✓ Real certificate</b>, given by {v.organization} to {v.name}</p>
        <Button onClick={() => window.print()}>Print / save as PDF</Button>
      </div>
      <div className="shadow print:shadow-none"><CertificateSheet s={{ ...v, checkAt: v.url.replace(/^https?:\/\//, '').replace(/\/[^/]+$/, ''), logoUrl: v.hasLogo ? `${base}/logo` : null }} /></div>
    </main>
  );
}
