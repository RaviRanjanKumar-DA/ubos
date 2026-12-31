'use client';

import { Badge, Card, Message } from '@ubos/ui/kit';
import { usePlatform } from '@ubos/ui/query';

interface Connection { key: string; title: string; state: 'on' | 'missing' | 'optional'; opens: string; missing: string[]; addresses?: { label: string; url: string }[]; page?: string }
const LOOK = { on: ['ok', 'Connected'], missing: ['warn', 'To set up'], optional: ['grey', 'Optional'] } as const;

/** Settings → Connections: what this server is connected to, what each one opens, and what is still missing. */
export function Connections() {
  const { data, error } = usePlatform<{ items: Connection[] }>('/platform/v1/connections');
  if (!data) return error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  const open = data.items.filter((c) => c.state === 'missing').length;
  return (
    <Card title="Connections">
      <p className="small muted mt-0">{open ? `${open} still to set up. The features behind them are built and start working once they are connected.` : 'Everything needed is connected.'} Server settings are entered in cPanel, Setup Node.js App, Environment variables; restart the app after that.</p>
      <ul className="m-0 list-none divide-y divide-line p-0">
        {data.items.map((c) => (
          <li key={c.key} className="py-3">
            <div className="flex items-start justify-between gap-3"><b>{c.title}</b><Badge tone={LOOK[c.state][0]}>{LOOK[c.state][1]}</Badge></div>
            <p className="small muted my-1">{c.opens}</p>
            {c.state !== 'on' && c.missing.length > 0 && <p className="small my-1">Empty on the server: {c.missing.map((m) => <code key={m} className="mr-2 break-all">{m}</code>)}</p>}
            {c.state !== 'on' && c.addresses?.map((a) => <p key={a.label} className="small my-1">{a.label}: <code className="break-all">{a.url}</code></p>)}
            {c.page && c.state !== 'on' && <a className="small" href={c.page}>Set it up</a>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
