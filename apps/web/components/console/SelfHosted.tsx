'use client';

import { useCallback, useEffect, useState } from 'react';
import { platformApi, ApiError } from '@/lib/api';
import { Badge, Button, Card, DataTable, Field, Input, Message, Stat, StatRow } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { LICENCE_LIMITS, STATE_TONE, day, inOneYear, usage, type IssuedLicence, type SelfHostStatus } from '@/lib/selfhost';

const err = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');

/** Platform Console (7.7): on ubos.in, issue licences for self-hosted customers; on a self-hosted server, its licence and updates. */
export function SelfHosted() {
  const [s, setS] = useState<SelfHostStatus | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => platformApi<SelfHostStatus>('/platform/v1/selfhost').then(setS).catch((e) => setMsg({ kind: 'error', text: err(e) })), []);
  useEffect(() => { load(); }, [load]);
  if (!s) return <Message kind={msg?.kind}>{msg?.text ?? 'Loading…'}</Message>;
  return (
    <div className="flex flex-col gap-4">
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <ThisServer s={s} />
      {!s.install.selfHosted && <Issuer s={s} onChanged={load} onMsg={setMsg} />}
    </div>
  );
}

function ThisServer({ s }: { s: SelfHostStatus }) {
  const i = s.install;
  if (!i.selfHosted) return <Card title="This server"><p className="m-0">Hosted edition (ubos.in), version <b>{i.version}</b>. Self-hosted servers compare their version with this one.</p></Card>;
  const users = i.licence ? usage(i.used.users, i.licence.maxUsers) : null;
  const orgs = i.licence ? usage(i.used.orgs, i.licence.maxOrgs) : null;
  return (
    <Card title="This server's licence" actions={<Badge tone={STATE_TONE[i.state]}>{i.stateText}</Badge>}>
      {i.error && <Message kind="error">Licence problem: {i.error}. Put the licence lines from your UBOS provider in /opt/ubos/.env, then run ubos.sh start.</Message>}
      {i.licence && <p className="mt-0">Licensed to <b>{i.licence.customer}</b> until <b>{day(i.licence.expiresAt)}</b>.</p>}
      <StatRow>
        <Stat label="Active users" value={users?.text ?? i.used.users} />
        <Stat label="Organizations" value={orgs?.text ?? i.used.orgs} />
        <Stat label="Version" value={i.version} />
        <Stat label="Updates" value={i.update ? (i.update.available ? `${i.update.latest} available` : 'Up to date') : 'Not checked yet'} note={i.update?.available ? 'Ask your UBOS provider for the new package, then run ubos.sh update.' : undefined} />
      </StatRow>
    </Card>
  );
}

function Issuer({ s, onChanged, onMsg }: { s: SelfHostStatus; onChanged: () => void; onMsg: (m: { kind: 'error' | 'notice'; text: string } | null) => void }) {
  const [form, setForm] = useState({ customer: '', email: '', note: '', maxOrgs: 1, maxUsers: 25, expiresAt: inOneYear() });
  const [env, setEnv] = useState<{ customer: string; env: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); onMsg(null); try { await fn(); } catch (e) { onMsg({ kind: 'error', text: err(e) }); } setBusy(false); };
  const createKey = () => run(async () => { await platformApi('/platform/v1/selfhost/signing-key', { method: 'POST' }); onMsg({ kind: 'notice', text: 'Signing key created.' }); onChanged(); });
  const issue = (e: React.FormEvent) => { e.preventDefault(); run(async () => {
    const r = await platformApi<{ env: string }>('/platform/v1/selfhost/licences', { method: 'POST', body: { ...form, email: form.email || null, note: form.note || null, expiresAt: new Date(`${form.expiresAt}T23:59:59+05:30`).toISOString() } });
    setEnv({ customer: form.customer, env: r.env }); onChanged();
  }); };
  const show = (l: IssuedLicence) => run(async () => { const r = await platformApi<{ env: string }>(`/platform/v1/selfhost/licences/${l.id}`); setEnv({ customer: l.customer, env: r.env }); });
  const revoke = async (l: IssuedLicence) => { if (await askConfirm(`Mark ${l.customer}'s licence as revoked? It works offline, so their server keeps it until ${day(l.expiresAt)}.`)) run(async () => { await platformApi(`/platform/v1/selfhost/licences/${l.id}/revoke`, { method: 'POST' }); onChanged(); }); };
  const L = LICENCE_LIMITS;
  if (!s.issuer) return <Card title="Licences for self-hosted customers"><p className="mt-0">Create the signing key once. Every licence is signed with it, and every self-hosted package checks licences with its public half.</p><Button onClick={createKey} disabled={busy}>Create signing key</Button></Card>;
  return (
    <>
      <Card title="Issue a licence">
        <form onSubmit={issue} className="grid gap-3 md:grid-cols-3">
          <Field label="Customer (as on the contract)" className="md:col-span-2"><Input value={form.customer} onChange={(e) => setForm({ ...form, customer: e.target.value })} required minLength={2} maxLength={120} /></Field>
          <Field label="Licence ends"><Input type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} required /></Field>
          <Field label="Organizations"><Input type="number" min={L.maxOrgs.min} max={L.maxOrgs.max} value={form.maxOrgs} onChange={(e) => setForm({ ...form, maxOrgs: Number(e.target.value) })} required /></Field>
          <Field label="Active users"><Input type="number" min={L.maxUsers.min} max={L.maxUsers.max} value={form.maxUsers} onChange={(e) => setForm({ ...form, maxUsers: Number(e.target.value) })} required /></Field>
          <Field label="Customer email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={200} /></Field>
          <Field label="Note" className="md:col-span-3"><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={500} placeholder="Order number, server name…" /></Field>
          <div className="md:col-span-3"><Button type="submit" disabled={busy}>{busy ? 'Signing…' : 'Issue licence'}</Button></div>
        </form>
      </Card>
      {env && (
        <Card title={`Licence for ${env.customer}`} actions={<Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(env.env)}>Copy</Button>}>
          <p className="small muted mt-0">Send these lines to the customer's IT person. They go into /opt/ubos/.env on their server (the installer asks for them).</p>
          <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-all rounded border border-line p-3 text-xs">{env.env}</pre>
        </Card>
      )}
      <Card title="Licences issued">
        <DataTable rows={s.licences} rowKey={(l) => l.id} empty="No licences yet." columns={[
          { key: 'c', label: 'Customer', render: (l) => <><b>{l.customer}</b>{l.note && <div className="small muted">{l.note}</div>}</> },
          { key: 'l', label: 'Limits', render: (l) => `${l.maxOrgs} org · ${l.maxUsers} users` },
          { key: 'e', label: 'Ends', render: (l) => day(l.expiresAt) },
          { key: 's', label: 'Status', render: (l) => <span className="inline-flex"><Badge tone={l.revokedAt ? 'grey' : new Date(l.expiresAt) < new Date() ? 'bad' : 'ok'}>{l.revokedAt ? 'Revoked' : new Date(l.expiresAt) < new Date() ? 'Ended' : 'Active'}</Badge></span> },
          { key: 'a', label: '', align: 'right', render: (l) => <span className="inline-flex gap-2"><Button size="sm" variant="ghost" onClick={() => show(l)} disabled={busy}>Show lines</Button>{!l.revokedAt && <Button size="sm" variant="ghost" onClick={() => revoke(l)} disabled={busy}>Revoke</Button>}</span> },
        ]} />
      </Card>
    </>
  );
}
