'use client';

import { contractBlocks } from '@ubos/shared';

export interface DocSigner { id?: string; name: string; role: string; status: string; signedAt: string | null; signedIp?: string | null; signatureType?: string | null; typedName?: string | null; signatureImage?: string | null }
export interface CertEvent { kind: string; at: string; ip: string | null; signer: string | null }

export const CT_STATUS: Record<string, [string, string]> = { draft: ['Draft', 'grey'], sent: ['Out for signing', 'warn'], signed: ['Signed', 'ok'], declined: ['Declined', 'bad'], voided: ['Cancelled', 'grey'] };
const ROLE: Record<string, string> = { customer: 'Customer', company: 'Company', witness: 'Witness' };
const EVENT: Record<string, string> = { created: 'Contract prepared', sent: 'Sent for signing', viewed: 'Opened the document', code_sent: 'One-time code sent to email', signed: 'Signed', declined: 'Declined', completed: 'Signed by everyone', voided: 'Cancelled by sender', reminded: 'Reminder sent' };
export const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** The contract text, rendered from safe blocks (text only — a template can never inject HTML). */
export function ContractText({ body }: { body: string }) {
  return (
    <div className="ct-doc">
      {contractBlocks(body).map((b, i) => {
        if (b.t === 'hr') return <hr key={i} />;
        if (b.t === 'blank') return <div key={i} className="ct-gap" />;
        const kids = b.parts.map((p, j) => (p.bold ? <b key={j}>{p.text}</b> : <span key={j}>{p.text}</span>));
        if (b.t === 'h1') return <h2 key={i} className="ct-h1">{kids}</h2>;
        if (b.t === 'h2') return <h3 key={i} className="ct-h2">{kids}</h3>;
        if (b.t === 'li') return <div key={i} className="ct-li">• {kids}</div>;
        return <p key={i}>{kids}</p>;
      })}
    </div>
  );
}

export function SignatureBlock({ signers }: { signers: DocSigner[] }) {
  return (
    <div className="ct-sigs">
      {signers.map((s, i) => (
        <div key={s.id ?? i} className="ct-sig">
          <div className="ct-sig-box">
            {s.status === 'signed' ? (s.signatureImage ? <img loading="lazy" decoding="async" src={s.signatureImage} alt={`Signature of ${s.name}`} /> : <span className="ct-typed">{s.typedName}</span>) : <span className="muted small">{s.status === 'declined' ? 'Declined' : 'Not signed yet'}</span>}
          </div>
          <b>{s.name}</b>
          <span className="small muted">{ROLE[s.role] ?? s.role}{s.signedAt ? ` · signed ${when(s.signedAt)}` : ''}</span>
        </div>
      ))}
    </div>
  );
}

/** The audit certificate: every step with time (IST) and IP, and the document fingerprint. */
export function Certificate({ number, bodyHash, events }: { number: string; bodyHash: string | null; events: CertEvent[] }) {
  return (
    <div className="ct-cert">
      <h3>Audit certificate — {number}</h3>
      <p className="small">Document fingerprint (SHA-256): <code className="ct-hash">{bodyHash ?? '—'}</code></p>
      <div className="table-wrap">
        <table className="table ct-cert-table">
          <thead><tr><th>When (IST)</th><th>What</th><th>Who</th><th>IP address</th></tr></thead>
          <tbody>{events.map((e, i) => <tr key={i}><td>{when(e.at)}</td><td>{EVENT[e.kind] ?? e.kind}</td><td>{e.signer ?? '—'}</td><td>{e.ip ?? '—'}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="small muted">Each signer confirmed their identity with a one-time code sent to their email before signing.</p>
    </div>
  );
}
