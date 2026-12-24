'use client';

import { useCallback, useEffect, useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { Badge, Button, Card, DataTable, Message } from '@ubos/ui/kit';
import { customerHref } from '../lib/nav';

interface Row { id: string; host: string; status: 'dns' | 'waiting' | 'live' | 'off'; problem: string | null; organization: string; tenantId: string }
const STATUS = { dns: ['Customer’s DNS not ready', 'grey'], waiting: ['Add to the server', 'warn'], live: ['Live', 'ok'], off: ['Take off the server', 'warn'] } as const;
const ORDER = { waiting: 0, off: 1, dns: 2, live: 3 } as const;

/** Platform Console (8.9): customers' own domains. The two jobs left for a person: add a name to the server, and take it off. */
export function CustomerDomains() {
  const [data, setData] = useState<{ ip: string | null; domains: Row[] } | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => platformApi<{ ip: string | null; domains: Row[] }>('/platform/v1/site-domains').then(setData).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const act = async (d: Row, path: string, text: (r: { status?: string; problem?: string | null }) => string) => { setErr(''); setNote(''); try { setNote(text(await platformApi(`/platform/v1/site-domains/${d.id}/${path}`, { method: 'POST' }))); await load(); } catch (e) { setErr((e as Error).message); } };
  return (
    <>
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      <Card title="How to add a domain">
        <ol className="m-0 flex flex-col gap-1 pl-5">
          <li>cPanel → Domains → Create a New Domain. Type the name and keep “Share document root” ticked.</li>
          <li>cPanel → SSL/TLS Status → tick the name → Run AutoSSL, for its certificate.</li>
          <li>Come back and press Check. It also goes live by itself within ten minutes, and the customer is told.</li>
        </ol>
        {data && !data.ip && <p className="mb-0 mt-3">The server address is not known. Set SITES_IP in the API settings, or customers cannot see what to type in their DNS.</p>}
      </Card>
      <Card title="Domains">
        <DataTable rows={data?.domains.toSorted((a, b) => ORDER[a.status] - ORDER[b.status])} rowKey={(d) => d.id} empty="No customer has added a domain yet." columns={[
          { key: 'host', label: 'Domain', render: (d) => <b className="break-all">{d.host}</b> },
          { key: 'org', label: 'Organization', render: (d) => <a href={customerHref(d.tenantId)}>{d.organization}</a> },
          { key: 'status', label: 'Status', render: (d) => <><Badge tone={STATUS[d.status][1]}>{STATUS[d.status][0]}</Badge>{d.status === 'dns' && d.problem && <div className="small muted">{d.problem}</div>}</> },
          { key: 'do', label: '', align: 'right', render: (d) => (d.status === 'off'
            ? <Button size="sm" variant="outline" onClick={() => act(d, 'taken-off', () => `${d.host} is off the list.`)}>Taken off</Button>
            : d.status !== 'live' && <Button size="sm" variant="outline" onClick={() => act(d, 'check', (r) => (r.status === 'live' ? `${d.host} is live.` : r.status === 'waiting' ? `${d.host} does not open over https yet. A new certificate can take a few minutes.` : r.problem ?? ''))}>Check</Button>) },
        ]} />
      </Card>
    </>
  );
}
