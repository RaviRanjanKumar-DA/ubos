'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { Pick } from '@/components/calling/Pick';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { AI_CALL_LIMITS as L, bodyOf, label as labels, languageOptions, toneOptions, toneText, type AiCallerForm, type AiCallingData, type AiNumber } from '@/lib/ai-calling';
import { VoicePicker } from './VoicePicker';

const clock = Array.from({ length: 25 }, (_, h) => [String(h), h === 0 || h === 24 ? 'Midnight' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`] as [string, string]);

/** Make or change an AI caller: how it sounds, what it knows, who takes over, and the number it answers. */
export function AiCallerEditor({ id, initial, data, onSaved, onCancel }: { id: string | null; initial: AiCallerForm; data: AiCallingData; onSaved: (problem: string | null) => void; onCancel: () => void }) {
  const [f, setF] = useState(initial);
  const [numbers, setNumbers] = useState<AiNumber[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<AiCallerForm>) => setF((x) => ({ ...x, ...p }));
  useEffect(() => { if (data.account.connected) api<AiNumber[]>('/api/v1/ai-calling/numbers').then(setNumbers).catch((e) => { setNumbers([]); setErr(errorText(e)); }); }, [data.account.connected]);
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await api<{ problem: string | null }>(id ? `/api/v1/ai-calling/callers/${id}` : '/api/v1/ai-calling/callers', { method: id ? 'PUT' : 'POST', body: bodyOf(f) }); onSaved(r.problem); }
    catch (e) { setErr(errorText(e)); setBusy(false); }
  };
  const people = data.people.filter((p) => p.hasMobile);
  const first = people.find((p) => p.value === f.handoverIds[0]);
  return (
    <Card title={id ? `Edit ${initial.name}` : 'New AI caller'} actions={<Button size="sm" variant="ghost" onClick={onCancel}>Close</Button>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <section className="grid gap-3">
          <h3 className="form-sub m-0">How it sounds</h3>
          <VoicePicker value={f.voice} onChange={(voice) => set({ voice, ...(f.name.trim() === labels.voice(f.voice) ? { name: labels.voice(voice) } : {}) })} />
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Name it uses" hint="It always says that it is an AI assistant."><Input value={f.name} required minLength={2} maxLength={30} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="Language"><Select value={f.language} onChange={(e) => set({ language: e.target.value, extraLanguages: f.extraLanguages.filter((l) => l !== e.target.value) })} options={languageOptions} /></Field>
            <Field label="Tone" hint={toneText(f.tone)}><Select value={f.tone} onChange={(e) => set({ tone: e.target.value })} options={toneOptions} /></Field>
          </div>
          <Pick label="Also speaks, when the customer does" options={languageOptions.filter(([k]) => k !== f.language).map(([value, label]) => ({ value, label }))} value={f.extraLanguages} onChange={(extraLanguages) => { if (extraLanguages.length <= L.languages) set({ extraLanguages }); }} hint={`Up to ${L.languages}.`} />
        </section>
        <section className="grid gap-3">
          <h3 className="form-sub m-0">What it knows</h3>
          <Field label="What the AI may tell customers" hint="Services, prices, timings, address, common questions and answers. It says only what is written here, and passes everything else to a person. Do not write anything secret.">
            <textarea className="input min-h-48" maxLength={L.knowledge} value={f.knowledge} onChange={(e) => set({ knowledge: e.target.value })} placeholder={'We teach Vastu and numerology, online and in Pune.\nBasic course: 8 classes on weekends, 6 PM to 7 PM, Rs 5,000.\nQuestion: Can I pay in parts? Answer: Yes, in two parts.'} />
          </Field>
        </section>
        <section className="grid gap-3">
          <h3 className="form-sub m-0">When a person is needed</h3>
          <Pick label="It connects the call to" options={people} value={f.handoverIds} onChange={(handoverIds) => { if (handoverIds.length <= L.handover) set({ handoverIds }); }} hint={people.length ? `The customer’s own agent (sticky caller or lead owner) comes first, if chosen here. Everyone else goes to ${first?.label ?? 'the first person you choose'}.` : undefined} />
          {data.people.length > people.length && <p className="small muted m-0">Not shown, because they have no mobile number saved: {data.people.filter((p) => !p.hasMobile).map((p) => p.label).join(', ')}.</p>}
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Connects from (IST)"><Select value={String(f.helpFrom)} onChange={(e) => set({ helpFrom: Number(e.target.value) })} options={clock.slice(0, -1)} /></Field>
            <Field label="Connects until (IST)" hint="Outside these hours the AI still helps, and your team gets a call-back task."><Select value={String(f.helpTo)} onChange={(e) => set({ helpTo: Number(e.target.value) })} options={clock.slice(1)} /></Field>
          </div>
        </section>
        <section className="grid gap-3">
          <h3 className="form-sub m-0">Phone</h3>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Number" hint={numbers && !numbers.length ? 'No number in your voice account yet. Rent or connect one there first.' : 'The number customers call and see.'}><Select value={f.phoneNumberId} onChange={(e) => set({ phoneNumberId: e.target.value })} options={[['', numbers ? 'None' : 'Loading…'], ...(numbers ?? []).map((n) => [n.id, n.phone] as [string, string])]} /></Field>
            <Field label="Incoming calls"><Select value={f.answersCalls ? 'on' : 'off'} onChange={(e) => set({ answersCalls: e.target.value === 'on' })} options={[['on', 'The AI answers this number'], ['off', 'Only used for campaigns']]} /></Field>
          </div>
          {f.answersCalls && <Field label="First sentence (optional)" hint="Empty: a greeting in the chosen language with your business name."><Input value={f.greeting} maxLength={L.greeting} onChange={(e) => set({ greeting: e.target.value })} /></Field>}
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="Longest call (minutes)"><Input type="number" required min={L.maxMinutes.min} max={L.maxMinutes.max} value={f.maxMinutes} onChange={(e) => set({ maxMinutes: Number(e.target.value) })} /></Field>
            <Field label="Calls at the same time"><Input type="number" required min={L.parallel.min} max={L.parallel.max} value={f.parallel} onChange={(e) => set({ parallel: Number(e.target.value) })} /></Field>
            <Field label="Campaign calls per day"><Input type="number" required min={L.callsPerDay.min} max={L.callsPerDay.max} value={f.callsPerDay} onChange={(e) => set({ callsPerDay: Number(e.target.value) })} /></Field>
            <Field label="Status"><Select value={f.isActive ? 'on' : 'off'} onChange={(e) => set({ isActive: e.target.value === 'on' })} options={[['on', 'On'], ['off', 'Off']]} /></Field>
          </div>
        </section>
        <Message kind="error">{err}</Message>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Card>
  );
}
