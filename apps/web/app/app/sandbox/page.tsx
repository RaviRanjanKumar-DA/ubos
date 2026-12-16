'use client';

import { useCallback, useEffect, useState } from 'react';
import { sandboxTimeLeft } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { columnLabel, signInTo } from '@/lib/sandbox';

interface Sandbox { id: string; slug: string; name: string; createdAt: string; expiresAt: string; createdBy: string | null; heldMails: number }
interface State { inSandbox: boolean; sandboxes: Sandbox[]; limits: { maxSampleLeads: number; days: number }; copies: Record<string, string> }
interface Change { kind: string; kindLabel: string; key: string; label: string; action: 'add' | 'change'; changed: string[]; blockers: string[] }
interface Mail { id: string; to: string; subject: string; body: string; at: string }

const NOT_COPIED = 'Leads, customers, conversations, calls, files, invoices, connected accounts, integrations, API keys and webhooks';
const when = (d: string) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/** Sandbox (7.3): make a test copy of the organization, try changes there, then deploy chosen ones to live. */
export default function SandboxPage() {
  const { version } = useShell();
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [samples, setSamples] = useState('50');
  const load = useCallback(() => api<State>('/api/v1/sandbox').then(setS).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load, version]);

  async function make() {
    setBusy(true); setErr(''); setNote('');
    try {
      const r = await api<{ slug: string; samples: number }>('/api/v1/sandbox', { method: 'POST', body: { sampleLeads: Number(samples) || 0 } });
      setNote(`Sandbox ready with ${r.samples} sample leads. Sign in to it with organization code ${r.slug} and your usual password.`);
      await load();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }
  async function remove(sb: Sandbox) {
    if (!(await askConfirm(`Remove this sandbox? Everything in ${sb.slug} is deleted. Live is not touched.`, 'Remove'))) return;
    setBusy(true);
    try { await api(`/api/v1/sandbox/${sb.id}`, { method: 'DELETE' }); setNote('Sandbox removed.'); await load(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }

  if (s?.inSandbox) {
    return (
      <>
        <PageHeader title="Sandbox" />
        <Card><p className="m-0">You are inside a sandbox. To compare it with live and deploy changes, go back to the live organization and open Sandbox there.</p></Card>
      </>
    );
  }
  const sb = s?.sandboxes[0];
  return (
    <>
      <PageHeader title="Sandbox" note="A test copy of your organization’s settings. Try new stages, fields, roles and automations without touching live data, then deploy the ones you like." />
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      {s && !sb && (
        <Card title="Make a sandbox">
          <p className="small muted mt-0">Copied: {Object.values(s.copies).join(', ')} and other settings. Not copied: {NOT_COPIED}. Only you and organization admins can sign in to it, and its emails go only to your team. It is removed after {s.limits.days} days.</p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Made-up sample leads" hint={`0 to ${s.limits.maxSampleLeads}`}><Input type="number" min={0} max={s.limits.maxSampleLeads} value={samples} onChange={(e) => setSamples(e.target.value)} className="w-32" /></Field>
            <Button onClick={make} disabled={busy}>{busy ? 'Copying…' : 'Make sandbox'}</Button>
          </div>
        </Card>
      )}
      {sb && (
        <div className="grid gap-4">
          <Card title={sb.name} actions={<Badge tone="warn">{sandboxTimeLeft(sb.expiresAt)}</Badge>}>
            <div className="small muted mb-3">Organization code <b className="text-ink">{sb.slug}</b> · made {when(sb.createdAt)}{sb.createdBy ? ` by ${sb.createdBy}` : ''} · removed on {when(sb.expiresAt)}</div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => signInTo(sb.slug)}>Open sandbox</Button>
              <Button variant="ghost" onClick={() => remove(sb)} disabled={busy}>Remove</Button>
            </div>
            <p className="small muted mb-0">Opening it signs you out here. Use “Back to live” on the sandbox banner to return.</p>
          </Card>
          <Changes id={sb.id} />
          <Outbox id={sb.id} count={sb.heldMails} />
        </div>
      )}
    </>
  );
}

/** What deploying would add or change in live; nothing in live is ever deleted. */
function Changes({ id }: { id: string }) {
  const [rows, setRows] = useState<Change[] | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const k = (c: Change) => `${c.kind}|${c.key}`;
  const load = useCallback(() => api<{ changes: Change[] }>(`/api/v1/sandbox/${id}/changes`).then((r) => { setRows(r.changes); setPick(new Set(r.changes.filter((c) => !c.blockers.length).map(k))); }).catch((e) => setErr(errorText(e))), [id]);
  useEffect(() => { load(); }, [load]);
  const toggle = (c: Change) => setPick((p) => { const n = new Set(p); if (n.has(k(c))) n.delete(k(c)); else n.add(k(c)); return n; });

  async function deploy() {
    const items = (rows ?? []).filter((c) => pick.has(k(c))).map((c) => ({ kind: c.kind, key: c.key }));
    if (!items.length || !(await askConfirm(`Put ${items.length} change${items.length === 1 ? '' : 's'} live? They apply to the live organization straight away.`, 'Deploy'))) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ done: unknown[]; skipped: { label: string; reason: string }[] }>(`/api/v1/sandbox/${id}/deploy`, { method: 'POST', body: { items } });
      setNote(`${r.done.length} change${r.done.length === 1 ? '' : 's'} deployed.${r.skipped.length ? ` Skipped: ${r.skipped.map((x) => `${x.label} (${x.reason})`).join('; ')}` : ''}`);
      await load();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }

  return (
    <Card title="Changes to deploy" actions={<div className="flex gap-2"><Button variant="ghost" size="sm" onClick={load}>Refresh</Button><Button size="sm" onClick={deploy} disabled={busy || !pick.size}>Deploy selected ({pick.size})</Button></div>}>
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      <p className="small muted mt-0">Stages, lead fields, lists of choices, labels and automation rules made or changed in the sandbox. Deleting something in the sandbox does not delete it in live. A rule that uses a new stage can go together with that stage.</p>
      <DataTable rows={rows} rowKey={k} empty="No differences: the sandbox matches live." columns={[
        { key: 'p', label: '', render: (c) => <input type="checkbox" aria-label={`Deploy ${c.label}`} checked={pick.has(k(c))} onChange={() => toggle(c)} /> },
        { key: 'k', label: 'Kind', render: (c) => c.kindLabel },
        { key: 'l', label: 'Item', render: (c) => <b>{c.label}</b> },
        { key: 'a', label: 'Change', render: (c) => <Badge tone={c.action === 'add' ? 'ok' : 'brand'}>{c.action === 'add' ? 'New' : 'Changed'}</Badge> },
        { key: 'd', label: 'Details', render: (c) => c.blockers.length ? <span className="small" style={{ color: 'var(--bad)' }}>{c.blockers.join('; ')}</span> : <span className="small muted">{c.changed.map(columnLabel).join(', ')}</span> },
      ]} />
    </Card>
  );
}

/** Emails the sandbox kept back because they were addressed outside the team. */
function Outbox({ id, count }: { id: string; count: number }) {
  const [mails, setMails] = useState<Mail[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { api<{ mails: Mail[] }>(`/api/v1/sandbox/${id}/outbox`).then((r) => setMails(r.mails)).catch(() => setMails([])); }, [id, count]);
  return (
    <Card title="Emails kept back">
      <p className="small muted mt-0">Emails the sandbox would have sent to people outside your team. They were not sent.</p>
      <DataTable rows={mails} rowKey={(m) => m.id} empty="None so far." columns={[
        { key: 't', label: 'When', render: (m) => <span className="small">{when(m.at)}</span> },
        { key: 'o', label: 'To', render: (m) => m.to },
        { key: 's', label: 'Subject', render: (m) => <><button className="btn sm ghost" onClick={() => setOpen(open === m.id ? null : m.id)}>{m.subject}</button>{open === m.id && <pre className="small mt-2 whitespace-pre-wrap">{m.body}</pre>}</> },
      ]} />
    </Card>
  );
}
