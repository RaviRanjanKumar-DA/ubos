'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { PickWorkspace } from '@/components/PickWorkspace';
import { AiCallLog } from '@/components/ai-calling/AiCallLog';
import { AiCallerEditor } from '@/components/ai-calling/AiCallerEditor';
import { VoiceAccount } from '@/components/ai-calling/VoiceAccount';
import { Badge, Button, Card, Message, PageHeader, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { NEW_AI_CALLER, formOf, label, type AiCallerForm, type AiCallerRow, type AiCallingData } from '@/lib/ai-calling';

/** AI calling (8.38): the AI callers of a business line, their calls, and the voice account. */
export default function AiCallingPage() {
  const { me, version } = useShell();
  const ws = me.currentWorkspaceId;
  const [d, setD] = useState<AiCallingData | null>(null);
  const [view, setView] = useState<'callers' | 'calls' | 'account'>('callers');
  const [edit, setEdit] = useState<{ id: string | null; form: AiCallerForm } | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => api<AiCallingData>('/api/v1/ai-calling').then(setD).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { if (ws) { setD(null); setEdit(null); void load(); } }, [ws, version, load]);
  if (!ws) return <><PageHeader title="AI calling" /><PickWorkspace text="AI callers belong to a business line." /></>;

  const wide = me.permissions['crm.campaign.manage'] !== 'TEAM';
  const act = async (fn: () => Promise<unknown>, done: string) => { setErr(''); setNote(''); try { await fn(); setNote(done); await load(); } catch (e) { setErr(errorText(e)); } };
  const saved = async (problem: string | null) => { setEdit(null); setErr(problem ? `Saved, but not ready to call: ${problem}` : ''); setNote(problem ? '' : 'Saved.'); await load(); };
  return (
    <>
      <PageHeader title="AI calling" note="An AI caller answers your phone, helps with what you wrote down, and connects the customer to your team when a person is needed. It also rings a list of customers for you." actions={d && wide && view === 'callers' && !edit ? <Button onClick={() => setEdit({ id: null, form: NEW_AI_CALLER })}>+ New AI caller</Button> : undefined} />
      <Tabs value={view} onChange={(v) => { setView(v); setNote(''); setErr(''); }} items={[['callers', 'AI callers'], ['calls', 'Calls'], ['account', 'Voice account']]} />
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      {d && !d.account.connected && view === 'callers' && <Message kind="error">The voice account is not connected yet, so no calls are made or answered. {d.account.canConnect ? 'Connect it under “Voice account”.' : 'Ask an organization admin to connect it.'}</Message>}
      {edit && d && view === 'callers' && <AiCallerEditor id={edit.id} initial={edit.form} data={d} onCancel={() => setEdit(null)} onSaved={saved} />}
      {view === 'callers' && !edit && (!d ? <Card><p className="m-0 muted">Loading…</p></Card> : !d.callers.length ? <Card><p className="m-0 muted">No AI caller yet. Make one: choose a voice, a language and a tone, and write what it may tell your customers.</p></Card> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {d.callers.map((c) => <CallerCard key={c.id} c={c} d={d} wide={wide} onEdit={() => setEdit({ id: c.id, form: formOf(c) })} act={act} />)}
        </div>
      ))}
      {view === 'callers' && !edit && !!d?.callers.some((c) => c.ready && c.isActive) && <p className="small muted mt-3">To ring many customers, for example with a class update, make a campaign under <Link href="/app/campaigns">Bulk calling</Link> and choose “AI calls”.</p>}
      {view === 'calls' && d && <AiCallLog callers={d.callers} />}
      {view === 'account' && d && <VoiceAccount account={d.account} onDone={(t) => { setNote(t); void load(); }} />}
    </>
  );
}

function CallerCard({ c, d, wide, onEdit, act }: { c: AiCallerRow; d: AiCallingData; wide: boolean; onEdit: () => void; act: (fn: () => Promise<unknown>, done: string) => Promise<void> }) {
  const helpers = c.handoverIds.map((id) => d.people.find((p) => p.value === id)?.label).filter(Boolean).join(', ');
  return (
    <Card title={c.name} actions={<Badge tone={!c.isActive ? 'grey' : c.ready ? 'ok' : 'warn'}>{!c.isActive ? 'Off' : c.ready ? 'Ready' : 'Not ready'}</Badge>}>
      <div className="grid gap-3">
      <p className="m-0 flex flex-wrap gap-1">{[label.voice(c.voice), label.tone(c.tone), label.language(c.language), ...c.extraLanguages.map(label.language)].map((x, i) => <Badge key={`${i}${x}`}>{x}</Badge>)}</p>
      <p className="small m-0">“{c.hello}”</p>
      {c.problem && <Message kind="error">{c.problem}</Message>}
      <p className="small muted m-0">{c.answersCalls ? `Answers ${c.phoneNumber}` : 'Used for campaigns'} · {helpers ? `Connects to ${helpers}` : 'Cannot connect to a person: your team gets a task'}</p>
      <p className="small muted m-0">Last 30 days: {c.last30.in} incoming, {c.last30.out} outgoing, {c.last30.minutes} minutes</p>
      {wide && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit}>Edit</Button>
          <Button size="sm" variant="ghost" disabled={!c.ready || !c.isActive || !d.myMobile} title={d.myMobile ? undefined : 'Add your mobile number to your profile first'} onClick={() => act(() => api(`/api/v1/ai-calling/callers/${c.id}/test`, { method: 'POST', body: {} }), `${c.name} is calling your phone.`)}>Call me to hear it</Button>
          <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(`Remove ${c.name}? Its calls stay in the call log.`)) await act(() => api(`/api/v1/ai-calling/callers/${c.id}`, { method: 'DELETE' }), `${c.name} removed.`); }}>Remove</Button>
        </div>
      )}
      </div>
    </Card>
  );
}
