'use client';

import { useState } from 'react';
import { CONNECTION_FIELDS } from '@ubos/shared';
import { platformApi } from '@ubos/ui/api';
import { Badge, Button, Card, Field, Input, Message } from '@ubos/ui/kit';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { errText, type Msg } from '../lib/settings';

const PATH = '/platform/v1/connections';
interface Connection {
  key: string; title: string; state: 'on' | 'missing' | 'optional'; opens: string; missing: string[]; addresses?: { label: string; url: string }[]; page?: string;
  fields: { name: string; /** Where the value in use comes from. */ from: 'console' | 'server' | null }[];
}
interface Answer { items: Connection[] }
const LOOK = { on: ['ok', 'Connected'], missing: ['warn', 'To set up'], optional: ['grey', 'Optional'] } as const;
const SAVED = { console: 'Saved here; type only to replace', server: 'Set on the server; type to use another' } as const;

/** Settings → Connections: what this server is connected to, what each one opens, and the keys of each. */
export function Connections() {
  const { data, error } = usePlatform<Answer>(PATH);
  if (!data) return error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  const open = data.items.filter((c) => c.state === 'missing').length;
  return (
    <Card title="Connections">
      <p className="small muted mt-0">{open ? `${open} still to set up. The features behind them are built and start working once they are connected.` : 'Everything needed is connected.'}</p>
      <ul className="m-0 list-none divide-y divide-line p-0">{data.items.map((c) => <Row key={c.key} c={c} />)}</ul>
    </Card>
  );
}

function Row({ c }: { c: Connection }) {
  const [open, setOpen] = useState(false);
  const here = c.fields.length > 0;
  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-3"><b>{c.title}</b><Badge tone={LOOK[c.state][0]}>{LOOK[c.state][1]}</Badge></div>
      <p className="small muted my-1">{c.opens}</p>
      {!here && c.state !== 'on' && c.missing.length > 0 && <p className="small my-1">Set on the server (cPanel, Setup Node.js App): {c.missing.map((m) => <code key={m} className="mr-2 break-all">{m}</code>)}</p>}
      {c.page && <a className="small" href={c.page}>{c.state === 'on' ? 'Change' : 'Set it up'}</a>}
      {here && <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : c.state === 'on' ? 'Change keys' : 'Enter keys'}</Button>}
      {open && <Keys c={c} />}
    </li>
  );
}

function Keys({ c }: { c: Connection }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Record<string, string>>({});
  const [currentPassword, setPassword] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const from = (name: string) => c.fields.find((x) => x.name === name)?.from ?? null;
  const put = async (values: Record<string, string | null>, done: string) => {
    setBusy(true); setMsg(null);
    try {
      qc.setQueryData(platformKey(PATH), await platformApi<Answer>(`${PATH}/${c.key}`, { method: 'PUT', body: { values, currentPassword } }));
      setF({}); setPassword(''); setMsg({ kind: 'notice', text: done });
    } catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
    setBusy(false);
  };
  const mine = c.fields.filter((x) => x.from === 'console');
  return (
    <form className="mt-3 max-w-xl" onSubmit={(e) => { e.preventDefault(); void put(f, 'Saved. It works at once.'); }}>
      {c.addresses?.map((a) => <p key={a.label} className="small my-1">{a.label}: <code className="break-all">{a.url}</code></p>)}
      {CONNECTION_FIELDS[c.key].map((x) => {
        const now = from(x.name);
        return (
          <Field key={x.name} label={`${x.label}${x.optional ? ' (optional)' : ''}`} hint={x.hint} className="mt-3">
            <Input type={x.secret ? 'password' : 'text'} autoComplete={x.secret ? 'new-password' : 'off'} spellCheck={false} placeholder={now ? SAVED[now] : ''} value={f[x.name] ?? ''} onChange={(e) => setF({ ...f, [x.name]: e.target.value })} />
          </Field>
        );
      })}
      <Field label="Your own password" hint="Asked every time, because these keys open mail and sign-ins" className="mt-3 mb-3"><Input type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !Object.values(f).some((v) => v.trim())}>Save</Button>
        {mine.length > 0 && <Button type="button" variant="ghost" disabled={busy || !currentPassword} onClick={() => put(Object.fromEntries(mine.map((x) => [x.name, null])), 'Taken out. The server’s own settings are used again.')}>Take out the keys saved here</Button>}
      </div>
    </form>
  );
}
