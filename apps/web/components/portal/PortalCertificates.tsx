'use client';

import { useEffect, useState } from 'react';
import { portalApi } from '@/lib/portal';

interface Row { id: string; number: string; course: string; issuedOn: string; code: string }

/** Customer portal: the customer's certificates, above their courses. Shows nothing when there are none. */
export function PortalCertificates({ org }: { org: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { portalApi<Row[]>(org, '/certificates').then(setRows).catch(() => setRows([])); }, [org]);
  if (!rows.length) return null;
  return (
    <ul className="portal-list mb-4">
      {rows.map((c) => (
        <li key={c.id}><div><b>Certificate: {c.course}</b><div className="small muted">{c.number} · {new Date(c.issuedOn).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })}</div></div><a className="btn sm outline" href={`/certificate/${encodeURIComponent(org)}/${c.code}`} target="_blank" rel="noreferrer">Open</a></li>
      ))}
    </ul>
  );
}
