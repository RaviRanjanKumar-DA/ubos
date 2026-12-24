'use client';

import { useCallback, useEffect, useState } from 'react';
import { SERVICE_TONE, serviceOpen, type ServiceStatus } from '@ubos/shared';
import { ServiceThread } from '@/components/business/ServiceThread';
import { Badge, Button, Card, Empty, Field, Input, Message, Tabs } from '@/components/ui';
import { inr } from '@/lib/money';
import { saveBlob } from '@/lib/services';
import { setupApi, setupFile, setupUpload, type Work, type WorkDetail } from '@/lib/setup-partner';

const LABEL: Record<ServiceStatus, string> = { awaiting_payment: '', new: 'New', working: 'Working', needs_papers: 'Waiting for the customer', done: 'Done', declined: 'You said no', cancelled: 'Cancelled' };
const ACTION: Partial<Record<ServiceStatus, string>> = { working: 'Start', needs_papers: 'Ask for something', done: 'Mark as done', declined: 'Cannot take it' };
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.docx,.xlsx,.csv,.txt';

/** The partner's work, open first. */
export function WorkList({ orders, reload }: { orders: Work[]; reload: () => void }) {
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [id, setId] = useState<string | null>(null);
  // The mail link opens one piece of work directly: /service-partner?order=<id>
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('order'); const w = orders.find((o) => o.id === q); if (w) { setId(w.id); setTab(serviceOpen(w.status) ? 'open' : 'closed'); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = orders.filter((o) => serviceOpen(o.status) === (tab === 'open'));
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[['open', `Open (${orders.filter((o) => serviceOpen(o.status)).length})`], ['closed', 'Closed']]} />
      {!shown.length && <Empty>{tab === 'open' ? 'No open work. We email you when a customer orders something.' : 'Nothing here yet.'}</Empty>}
      <div className="flex flex-col gap-3">
        {shown.map((o) => (
          <Card key={o.id} title={o.title} actions={<Badge tone={SERVICE_TONE[o.status]}>{LABEL[o.status]}</Badge>}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{o.customer} · {o.number} · Your fee {inr(o.feePaise)}{o.feePaid && ' (received)'}{o.commissionPaise > 0 && ` · UBOS commission ${inr(o.commissionPaise)}${o.commissionPaid ? ' (paid)' : ''}`}</span>
              <Button size="sm" variant="outline" aria-expanded={id === o.id} onClick={() => setId(id === o.id ? null : o.id)}>{id === o.id ? 'Close' : 'Open'}</Button>
            </div>
            {id === o.id && <WorkView id={o.id} reload={reload} />}
          </Card>
        ))}
      </div>
    </>
  );
}

function WorkView({ id, reload }: { id: string; reload: () => void }) {
  const [d, setD] = useState<WorkDetail | null>(null);
  const [move, setMove] = useState<ServiceStatus | null>(null);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => setupApi<WorkDetail>(`/orders/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const run = async (job: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await job(); await load(); reload(); return true; } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); return false; } finally { setBusy(false); } };
  const change = async (e: React.FormEvent) => { e.preventDefault(); if (await run(() => setupApi(`/orders/${id}/status`, { status: move, note: note.trim() || undefined, reference: reference.trim() || undefined }))) { setMove(null); setNote(''); setReference(''); } };
  const upload = async (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget; if (await run(() => setupUpload(`/orders/${id}/papers?${new URLSearchParams({ title: title.trim(), fileName: file!.name })}`, file!))) { setTitle(''); setFile(null); form.reset(); } };
  if (!d) return err ? <Message kind="error">{err}</Message> : <Empty>Loading…</Empty>;
  const start = d.status === 'new' || d.status === 'needs_papers';
  return (
    <div className="flex flex-col gap-4 border-0 border-t border-solid border-border pt-4">
      <Message kind="error">{err}</Message>
      {d.status === 'new' && <Message>Start the work to see the customer’s contact details and papers.</Message>}
      {d.closedNote && <p className="m-0 text-sm">Reason: {d.closedNote}</p>}
      {d.contact && <p className="m-0 break-words text-sm">{[d.contact.name, d.contact.mobile, d.contact.email].filter(Boolean).join(' · ')}</p>}
      {d.note && <p className="m-0 whitespace-pre-line text-sm">Customer’s note: {d.note}</p>}
      <div className="flex flex-wrap gap-2">
        {d.moves.map((m) => m === 'working' && start
          ? <Button key={m} size="sm" disabled={busy} onClick={() => run(() => setupApi(`/orders/${id}/status`, { status: m }))}>{d.status === 'new' ? 'Start the work' : 'Continue the work'}</Button>
          : <Button key={m} size="sm" variant={m === 'declined' ? 'ghost' : 'outline'} disabled={busy} onClick={() => setMove(move === m ? null : m)}>{ACTION[m]}</Button>)}
        {d.open && !d.feePaid && d.feePaise > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => setupApi(`/orders/${id}/fee-received`, {}))}>Fee received</Button>}
      </div>
      {move && (
        <form onSubmit={change} className="flex flex-col gap-3 rounded-md border border-solid border-border p-3">
          <Field label={move === 'done' ? 'Message to the customer (optional)' : move === 'declined' ? 'Why can you not take it?' : 'What do you need?'}><Input required={move !== 'done'} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {move === 'done' && <Field label="Registration or acknowledgement number (optional)"><Input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
          <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy}>{ACTION[move]}</Button><Button size="sm" variant="ghost" onClick={() => setMove(null)}>Cancel</Button></div>
        </form>
      )}
      {d.open && (
        <>
          <ServiceThread me="partner" messages={d.messages} papers={d.papers} onOpen={(p) => run(async () => saveBlob(await setupFile(`/orders/${id}/papers/${p.id}/file`), p.fileName))}
            onSay={d.writable ? (body) => run(() => setupApi(`/orders/${id}/messages`, { body })) : undefined} />
          <form onSubmit={upload} className="flex flex-wrap items-end gap-3">
            <Field className="min-w-0 flex-1 basis-48" label="Send a certificate or paper"><Input required minLength={2} maxLength={120} placeholder="GST certificate" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field className="min-w-0 flex-1 basis-48" label="File, up to 10 MB"><Input required type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <Button type="submit" size="sm" disabled={busy || !file}>Send file</Button>
          </form>
        </>
      )}
      {d.status === 'done' && <p className="m-0 text-xs text-muted-foreground">Papers and contact details close 30 days after the work is done.</p>}
    </div>
  );
}
