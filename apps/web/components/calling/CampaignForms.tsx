'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { readCallNumbers } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { Button, Field, Input, Message, Select, Tabs } from '@/components/ui';
import { DialingFields } from '@/components/dialer/DialingFields';
import { CALL_PURPOSES, DIALING_DEFAULTS, NEW_AUDIENCE, NEW_CALLERS, callersBody, callersOf, dialingOf, filterBody, numbersText, pairs, sendNumbers, type AiForm, type AudienceForm, type CallOptions, type CallPurpose, type Campaign, type NumbersResult } from '@/lib/calling';
import { AiFields } from './AiFields';
import { AudienceFields } from './AudienceFields';
import { CallersFields } from './CallersFields';

function Modal({ title, busy, ok, disabled, err, onClose, onSubmit, children }: { title: string; busy: string; ok: string; disabled?: boolean; err: string; onClose: () => void; onSubmit: () => Promise<void>; children: ReactNode }) {
  const submit = (e: FormEvent) => { e.preventDefault(); void onSubmit(); };
  return (
    <div className="modal-bg" onClick={() => { if (!busy) onClose(); }}>
      <form className="modal modal-wide" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{title}</h2>
        {children}
        <Message kind="error">{err}</Message>
        <div className="row modal-actions">
          <Button variant="ghost" onClick={onClose} disabled={!!busy}>Cancel</Button>
          <Button type="submit" disabled={!!busy || disabled}>{busy || ok}</Button>
        </div>
      </form>
    </div>
  );
}
const problem = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

/** Fills a campaign that exists with pasted numbers and, when asked, with buyers who only have bills. */
async function fill(id: string, a: AudienceForm, say: (t: string) => void): Promise<string> {
  const done: string[] = [];
  if (a.source === 'paste') {
    const { rows } = readCallNumbers(a.text);
    done.push(numbersText(await sendNumbers(rows, (part) => api<NumbersResult>(`/api/v1/call-campaigns/${id}/numbers`, { method: 'POST', body: { rows: part } }), (n) => say(`Adding ${n} of ${rows.length}…`))));
  } else if (a.billed && a.source !== 'new') {
    let added = 0;
    for (;;) {
      const r = await api<{ added: number; left: number }>(`/api/v1/call-campaigns/${id}/billed`, { method: 'POST' });
      added += r.added;
      say(`Adding customers with bills, ${r.left} left…`);
      if (!r.left || !r.added) break;
    }
    done.push(`${added} customer(s) with bills added.`);
  }
  return done.join(' ');
}

export function NewCampaign({ opts, onClose, onDone }: { opts: CallOptions; onClose: () => void; onDone: (t: string) => void }) {
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState<CallPurpose>('sales');
  const [who, setWho] = useState(NEW_AUDIENCE);
  const [ready, setReady] = useState(false);
  const [callers, setCallers] = useState(NEW_CALLERS);
  const [dialing, setDialing] = useState(DIALING_DEFAULTS);
  const [ai, setAi] = useState<AiForm>({ aiCallerId: opts.aiCallers?.length === 1 ? opts.aiCallers[0].value : '', aiMessage: '' });
  const byAi = dialing.mode === 'ai';
  const [maxAttempts, setMax] = useState(3);
  const [retryAfterMin, setRetry] = useState(60);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const save = async () => {
    setBusy('Creating…'); setErr('');
    let made: string | null = null;
    try {
      const paste = who.source === 'paste';
      const body = { name, purpose, audience: paste ? 'both' : who.source, filter: paste ? null : filterBody(who.filter), maxAttempts, retryAfterMin, ...dialing, ...(byAi ? ai : callersBody(callers)) };
      let r: { id: string; leads: number };
      try { r = await api('/api/v1/call-campaigns', { method: 'POST', body }); }
      // Only buyers without a lead: the list starts empty and is filled right after.
      catch (e) { if (!(e instanceof ApiError && e.code === 'NO_LEADS' && who.billed)) throw e; r = await api('/api/v1/call-campaigns', { method: 'POST', body: { ...body, filter: null } }); }
      made = r.id;
      const more = await fill(r.id, who, setBusy);
      onDone(`${name} created.${r.leads ? ` ${r.leads} customer(s) on the list.` : ''} ${more}`.trim());
    } catch (e) {
      if (made) { onDone(`${name} was created, but not all customers could be added: ${problem(e)} Use “Add customers” for the rest.`); return; }
      setErr(problem(e)); setBusy('');
    }
  };
  return (
    <Modal title="New calling campaign" busy={busy} ok="Create campaign" disabled={!ready || (byAi ? !ai.aiCallerId || !ai.aiMessage.trim() : !callers.agentIds.length)} err={err} onClose={onClose} onSubmit={save}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} placeholder="e.g. Website leads this week" /></Field>
        <Field label="What the calls are for" hint={purpose === 'sales' ? 'People who refused marketing are left out.' : 'Also reaches people who refused marketing. Not for offers.'}><Select value={purpose} onChange={(e) => setPurpose(e.target.value as CallPurpose)} options={pairs(CALL_PURPOSES)} /></Field>
      </div>
      <h3 className="form-sub">Customers</h3>
      <AudienceFields opts={opts} value={who} purpose={purpose} onChange={setWho} onReady={setReady} />
      <h3 className="form-sub">Callers</h3>
      {opts.aiCallers && <Tabs value={byAi ? 'ai' : 'people'} onChange={(v) => setDialing({ ...dialing, mode: v === 'ai' ? 'ai' : 'preview' })} items={[['people', 'My team calls'], ['ai', 'AI calls']]} />}
      {byAi ? <AiFields callers={opts.aiCallers ?? []} value={ai} dialing={dialing} onChange={setAi} onDialing={setDialing} /> : <>
        <CallersFields users={opts.users} value={callers} onChange={setCallers} />
        <h3 className="form-sub">Calls</h3>
        <DialingFields value={dialing} cloud={opts.cloud} onChange={setDialing} />
      </>}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Field label="Tries per customer"><Input type="number" min={1} max={10} value={maxAttempts} onChange={(e) => setMax(Number(e.target.value))} required /></Field>
        <Field label="Minutes between tries"><Input type="number" min={5} max={10080} value={retryAfterMin} onChange={(e) => setRetry(Number(e.target.value))} required /></Field>
      </div>
    </Modal>
  );
}

/** Callers, sharing and dialing of a campaign that exists. Waiting customers of a caller who leaves go to the others. */
export function EditCallers({ c, opts, onClose, onDone }: { c: Campaign; opts: CallOptions; onClose: () => void; onDone: (t: string) => void }) {
  const [callers, setCallers] = useState(callersOf(c));
  const [dialing, setDialing] = useState(dialingOf(c));
  const [ai, setAi] = useState<AiForm>({ aiCallerId: c.aiCallerId ?? '', aiMessage: c.aiMessage ?? '' });
  const byAi = c.mode === 'ai';
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const save = async () => {
    setBusy('Saving…'); setErr('');
    try { await api(`/api/v1/call-campaigns/${c.id}`, { method: 'PATCH', body: { ...dialing, ...(byAi ? ai : callersBody(callers)) } }); onDone(`${c.name} saved.`); }
    catch (e) { setErr(problem(e)); setBusy(''); }
  };
  return (
    <Modal title={byAi ? `Message of ${c.name}` : `Callers of ${c.name}`} busy={busy} ok="Save" disabled={byAi ? !ai.aiCallerId || !ai.aiMessage.trim() : !callers.agentIds.length} err={err} onClose={onClose} onSubmit={save}>
      {byAi ? <AiFields callers={opts.aiCallers ?? []} value={ai} dialing={dialing} onChange={setAi} onDialing={setDialing} /> : <>
        <CallersFields users={opts.users} value={callers} onChange={setCallers} />
        <h3 className="form-sub">Calls</h3>
        <DialingFields value={dialing} cloud={opts.cloud} onChange={setDialing} />
      </>}
    </Modal>
  );
}

export function AddCustomers({ c, opts, onClose, onDone }: { c: Campaign; opts: CallOptions; onClose: () => void; onDone: (t: string) => void }) {
  const [who, setWho] = useState<AudienceForm>({ ...NEW_AUDIENCE, source: c.audience });
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const save = async () => {
    setBusy('Adding…'); setErr('');
    try {
      let text = '';
      if (who.source !== 'paste') {
        try { text = `${(await api<{ added: number }>(`/api/v1/call-campaigns/${c.id}/leads`, { method: 'POST', body: { filter: filterBody(who.filter), audience: who.source } })).added} customer(s) added to ${c.name}. `; }
        catch (e) { if (!(e instanceof ApiError && e.code === 'NO_LEADS' && who.billed)) throw e; }
      }
      onDone((text + await fill(c.id, who, setBusy)).trim());
    } catch (e) { setErr(problem(e)); setBusy(''); }
  };
  return (
    <Modal title={`Add customers to ${c.name}`} busy={busy} ok="Add" disabled={!ready} err={err} onClose={onClose} onSubmit={save}>
      <AudienceFields opts={opts} value={who} purpose={c.purpose} onChange={setWho} onReady={setReady} />
    </Modal>
  );
}
