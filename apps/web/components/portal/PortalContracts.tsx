'use client';

import { useEffect, useState } from 'react';
import { portalApi } from '@/lib/portal';
import { ContractText, CT_STATUS, SignatureBlock, type DocSigner } from '@/components/contracts/ContractDoc';

interface Row { id: string; number: string; title: string; status: string; sentAt: string | null; completedAt: string | null; signers: { name: string; status: string }[] }
interface One { id: string; number: string; title: string; body: string; status: string; signers: DocSigner[] }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Customer portal: contracts sent to this customer (read-only; signing happens through the emailed link). */
export function PortalContracts({ org }: { org: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState<One | null>(null);
  useEffect(() => { portalApi<Row[]>(org, '/contracts').then(setRows).catch(() => setRows([])); }, [org]);
  if (!rows.length) return null;
  return (
    <>
      <h3 className="portal-h2">Contracts</h3>
      <ul className="portal-list" style={{ marginBottom: 14 }}>
        {rows.map((c) => (
          <li key={c.id}>
            <div className="portal-li-main"><b>{c.title}</b><span className="small muted">{c.number}{c.sentAt ? ` · sent ${day(c.sentAt)}` : ''}{c.status === 'sent' ? ' · check your email for the signing link' : ''}</span></div>
            <div className="portal-li-amt"><span className={`badge ${CT_STATUS[c.status]?.[1] ?? 'grey'}`}>{CT_STATUS[c.status]?.[0] ?? c.status}</span></div>
            <div className="portal-li-act"><button className="btn sm outline" onClick={() => portalApi<One>(org, `/contracts/${c.id}`).then(setOpen)}>View</button></div>
          </li>
        ))}
      </ul>
      {open && (
        <div className="modal-bg" onClick={() => setOpen(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>{open.number}</h2><button className="btn sm ghost" onClick={() => setOpen(null)}>Close</button></div>
            <ContractText body={open.body} />
            <SignatureBlock signers={open.signers} />
          </div>
        </div>
      )}
    </>
  );
}
