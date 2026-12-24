'use client';

import Link from 'next/link';
import { useState } from 'react';
import { OCCASION_FIELDS, PARENT_FIELDS, PARENT_OCCASIONS, type ParentField, type ParentOccasion } from '@ubos/shared';
import { api } from '@/lib/api';
import type { Batch, How, MessageSetup, Sent } from '@/lib/batches';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { Badge, Button, Card, Field, Input, Message, Select, DataTable } from '@/components/ui';

const CHANNEL: Record<string, string> = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' };
type Msg = { kind: 'error' | 'notice'; text: string } | null;

/** Writing to all parents, what was sent, and what is sent by itself. */
export function Messages({ batch }: { batch: Batch }) {
  const path = `/api/v1/batches/${batch.id}`;
  const { data, error, refetch } = useApi<Sent[]>(`${path}/messages`);
  return (
    <>
      <Notice path={path} onSent={() => refetch()} />
      <Automatic />
      <Card title={t('Messages to parents')}>
        <Message kind="error">{error?.message}</Message>
        <DataTable rows={data ?? (error ? [] : null)} rowKey={(m) => m.id} empty={t('Nothing sent yet.')} columns={[
          { key: 'who', label: t('Student'), render: (m) => <>{m.student}<div className="text-xs break-all text-muted-foreground">{CHANNEL[m.channel]} · {m.to}</div></> },
          { key: 'what', label: t('Message'), render: (m) => <details><summary className="cursor-pointer">{m.occasion === 'notice' ? m.subject ?? m.body.slice(0, 60) : t(PARENT_OCCASIONS[m.occasion])}</summary><p className="m-0 mt-1 text-xs whitespace-pre-line text-muted-foreground">{m.body}</p></details> },
          { key: 'state', label: t('Status'), render: (m) => <>{m.status === 'sent' ? <Badge tone="ok">{t('Sent')}</Badge> : m.status === 'failed' ? <Badge tone="bad">{t('Not sent')}</Badge> : <Badge tone="grey">{t('Waiting')}</Badge>}<div className="text-xs text-muted-foreground">{m.error ? t(m.error) : istWhen(m.at)}</div></> },
        ]} />
      </Card>
    </>
  );
}

function Notice({ path, onSent }: { path: string; onSent: () => void }) {
  const [f, setF] = useState({ subject: '', message: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const r = await api<{ queued: number; noContact: number }>(`${path}/notice`, { method: 'POST', body: f });
      setMsg({ kind: r.queued ? 'notice' : 'error', text: [r.queued ? t('{n} messages go out in the next few minutes.', { n: r.queued }) : t('No message was sent.'), r.noContact ? t('{n} students have no parent we can write to.', { n: r.noContact }) : ''].filter(Boolean).join(' ') });
      if (r.queued) setF({ subject: '', message: '' });
      onSent();
    } catch (x) { setMsg({ kind: 'error', text: t(errorText(x)) }); }
    setBusy(false);
  };
  return (
    <Card title={t('Write to all parents of this batch')} className="mb-4">
      <form onSubmit={send} className="flex flex-col gap-3">
        <Message kind={msg?.kind}>{msg?.text}</Message>
        <Field label={t('Subject')}><Input required minLength={2} maxLength={150} placeholder={t('Holiday on Friday')} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <Field label={t('Message')}><textarea className="input" rows={4} required minLength={2} maxLength={1000} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></Field>
        <div><Button type="submit" disabled={busy}>{busy ? t('Sending…') : t('Send to parents')}</Button></div>
      </form>
    </Card>
  );
}

function Automatic() {
  const [open, setOpen] = useState(false);
  const { data, refetch } = useApi<MessageSetup>(open ? '/api/v1/batches/parent-messages' : null);
  return (
    <Card title={t('What parents are told, and how')} className="mb-4" actions={<Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Close') : t('Set up')}</Button>}>
      <p className="m-0 text-sm text-muted-foreground">{t('The same for all batches of this business line. Automatic messages are off until you switch them on.')}</p>
      {open && data && <Setup data={data} onSaved={() => refetch()} />}
    </Card>
  );
}

const HELP: Record<ParentOccasion, string> = { absent: 'Ten minutes after attendance is saved.', fee: 'Up to three days before the due date, and once more when it is three days late.', notice: 'When you press Send to parents.' };
function Setup({ data, onSaved }: { data: MessageSetup; onSaved: () => void }) {
  const [how, setHow] = useState(data.occasions);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const set = (o: ParentOccasion, v: Partial<How>) => setHow({ ...how, [o]: { ...how[o], ...v } });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api('/api/v1/batches/parent-messages', { method: 'PUT', body: how }); setMsg({ kind: 'notice', text: t('Saved.') }); onSaved(); } catch (x) { setMsg({ kind: 'error', text: t(errorText(x)) }); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="mt-4 flex flex-col gap-5">
      {(Object.keys(PARENT_OCCASIONS) as ParentOccasion[]).map((o) => {
        const h = how[o], tpl = data.templates.find((x) => x.id === h.templateId);
        return (
          <fieldset key={o} className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="p-0 font-semibold">{t(PARENT_OCCASIONS[o])}</legend>
            <span className="text-xs text-muted-foreground">{t(HELP[o])}</span>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={h.email} onChange={(e) => set(o, { email: e.target.checked })} />{t('By email')}</label>
            <Field label={t('By SMS or WhatsApp')}><Select value={h.templateId ?? ''} options={[['', t('Off')], ...data.templates.map((x): [string, string] => [x.id, `${CHANNEL[x.channel]}: ${x.name} (${x.language})`])]} onChange={(e) => { const next = data.templates.find((x) => x.id === e.target.value); set(o, { templateId: next?.id ?? null, fill: Array.from({ length: next?.blanks ?? 0 }, (_, i) => OCCASION_FIELDS[o][i] ?? 'student') }); }} /></Field>
            {tpl && <p className="m-0 rounded-md bg-secondary p-2 text-xs whitespace-pre-line">{tpl.body}</p>}
            {!!h.fill.length && <div className="grid gap-2 md:grid-cols-3">{h.fill.map((v, i) => <Field key={i} label={t('Blank {n}', { n: i + 1 })}><Select value={v} options={OCCASION_FIELDS[o].map((x) => [x, t(PARENT_FIELDS[x])])} onChange={(e) => set(o, { fill: h.fill.map((y, j) => (j === i ? (e.target.value as ParentField) : y)) })} /></Field>)}</div>}
          </fieldset>);
      })}
      <p className="m-0 text-xs text-muted-foreground">{t('SMS and WhatsApp need an approved template.')} <Link href="/app/outreach">{t('Templates')}</Link></p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button></div>
    </form>
  );
}
