'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { bodyFrom, toggle, type AgentForm, type AgentsData } from '@/lib/agents';

const hours = Array.from({ length: 13 }, (_, i) => i + 9).map((h) => [String(h), `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`] as [string, string]);

/** Make or change an agent: goal, tools (with "ask first"), when it runs, limits, and the voice call script. */
export function AgentEditor({ id, initial, data, onSaved, onCancel }: { id: string | null; initial: AgentForm; data: AgentsData; onSaved: () => void; onCancel: () => void }) {
  const [f, setF] = useState(initial);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<AgentForm>) => setF((x) => ({ ...x, ...p }));
  useEffect(() => { api<{ id: string; name: string }[]>(`/api/v1/ai-agents/people?workspaceId=${f.workspaceId}`).then(setPeople).catch(() => setPeople([])); }, [f.workspaceId]);
  const calls = f.tools.includes('call_lead');
  async function save() {
    setBusy(true); setErr('');
    try { await api(id ? `/api/v1/ai-agents/${id}` : '/api/v1/ai-agents', { method: id ? 'PUT' : 'POST', body: bodyFrom(f) }); onSaved(); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }
  return (
    <Card title={id ? `Edit ${initial.name}` : 'New AI agent'} actions={<Button size="sm" variant="ghost" onClick={onCancel}>Close</Button>}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name"><Input value={f.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Lead qualifier" /></Field>
        <Field label="Business line">
          <Select value={f.workspaceId} disabled={!!id} onChange={(e) => set({ workspaceId: e.target.value })} options={data.businessLines.filter((b) => b.canManage).map((b) => [b.id, b.name])} />
        </Field>
        <Field label="Goal and instructions" hint="What the agent should do with a lead, in plain words. It can only use the tools you tick below." className="md:col-span-2">
          <textarea className="input min-h-28" value={f.goal} maxLength={4000} onChange={(e) => set({ goal: e.target.value })} placeholder="Read the lead. If the property type and budget are missing, ask for a call. Add a short note with what you found and schedule a follow-up for tomorrow 11 AM." />
        </Field>
      </div>
      <h4 className="mb-1 mt-3">Tools</h4>
      <div className="grid gap-1">
        {data.tools.map((t) => (
          <div key={t.key} className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-72 items-center gap-2"><input type="checkbox" checked={f.tools.includes(t.key)} onChange={() => set({ tools: toggle(f.tools, t.key) })} /> {t.label}</label>
            {t.write && f.tools.includes(t.key) && (
              t.always ? <span className="small muted">always waits for a person’s OK</span>
                : <label className="small flex items-center gap-1"><input type="checkbox" checked={f.askFirst.includes(t.key)} onChange={() => set({ askFirst: toggle(f.askFirst, t.key) })} /> ask a person first</label>
            )}
          </div>
        ))}
      </div>
      <p className="small muted">Moving a lead to Won or Lost always waits for a person. The agent works only on the lead it was started on.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="When it runs"><Select value={f.trigger} onChange={(e) => set({ trigger: e.target.value })} options={data.triggers.map((t) => [t.value, t.label])} /></Field>
        {f.trigger === 'stale_lead' && <Field label="Days without activity"><Input type="number" min={1} max={90} value={f.staleDays} onChange={(e) => set({ staleDays: e.target.value })} /></Field>}
        <Field label="Acts for" hint="Its actions use this person’s permissions and are credited to them.">
          <Select value={f.runAsUserId} onChange={(e) => set({ runAsUserId: e.target.value })} options={people.map((p) => [p.id, p.name])} />
        </Field>
        <Field label="Steps per run" hint={`${data.limits.maxSteps.min}–${data.limits.maxSteps.max}`}><Input type="number" value={f.maxSteps} onChange={(e) => set({ maxSteps: e.target.value })} /></Field>
        <Field label="Runs per day" hint={`${data.limits.runsPerDay.min}–${data.limits.runsPerDay.max}`}><Input type="number" value={f.runsPerDay} onChange={(e) => set({ runsPerDay: e.target.value })} /></Field>
        <Field label="Status"><Select value={f.isActive ? 'on' : 'off'} onChange={(e) => set({ isActive: e.target.value === 'on' })} options={[['on', 'On'], ['off', 'Off']]} /></Field>
      </div>
      {calls && (
        <>
          <h4 className="mb-1 mt-3">Voice call script</h4>
          {!data.voiceReady && <Message kind="error">Add the voice calling account below before this agent can phone anyone.</Message>}
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Greeting" className="md:col-span-2"><Input value={f.greeting} maxLength={300} onChange={(e) => set({ greeting: e.target.value })} placeholder="Namaste, I am the AI assistant of …" /></Field>
            <Field label="Language"><Select value={f.language} onChange={(e) => set({ language: e.target.value })} options={[['english', 'English'], ['hindi', 'Hindi'], ['hinglish', 'Hinglish']]} /></Field>
            <Field label={`Questions (one per line, up to ${data.limits.questions})`} className="md:col-span-3">
              <textarea className="input min-h-24" value={f.questions} onChange={(e) => set({ questions: e.target.value })} placeholder={'What is your budget?\nWhich city is the property in?\nWhen do you want to start?'} />
            </Field>
            <Field label="Call from"><Select value={f.callFrom} onChange={(e) => set({ callFrom: e.target.value })} options={hours.slice(0, -1)} /></Field>
            <Field label="Call until"><Select value={f.callTo} onChange={(e) => set({ callTo: e.target.value })} options={hours.slice(1)} /></Field>
            <Field label="Calls per day"><Input type="number" value={f.callsPerDay} onChange={(e) => set({ callsPerDay: e.target.value })} /></Field>
          </div>
          <p className="small muted">The AI says it is an AI assistant, asks only these questions, never calls the same customer more than twice a week, and stops calling anyone who says no.</p>
        </>
      )}
      <Message kind="error">{err}</Message>
      <div className="mt-3 flex gap-2"><Button disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save agent'}</Button><Button variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </Card>
  );
}
