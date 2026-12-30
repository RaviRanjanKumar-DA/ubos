'use client';

import Link from 'next/link';
import { AI_CALL_LIMITS, campaignMessage } from '@ubos/shared';
import { Field, Select } from '@/components/ui';
import { HOUR_CHOICES, hourLabel } from '@/lib/dialer';
import type { AiForm, Dialing, Opt } from '@/lib/calling';

const hours = HOUR_CHOICES.map((h) => [String(h), hourLabel(h)] as [string, string]);

/** A campaign where the AI rings: who speaks, what it tells the customers, and in which hours. */
export function AiFields({ callers, value, dialing, onChange, onDialing }: { callers: Opt[]; value: AiForm; dialing: Dialing; onChange: (v: AiForm) => void; onDialing: (v: Dialing) => void }) {
  if (!callers.length) return <p className="small m-0">There is no AI caller that is ready in this business line. Make one under <Link href="/app/ai-calling">AI calling</Link> first.</p>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="Who speaks" className="md:col-span-2"><Select value={value.aiCallerId} onChange={(e) => onChange({ ...value, aiCallerId: e.target.value })} options={[['', 'Choose an AI caller'], ...callers.map((c) => [c.value, c.label] as [string, string])]} /></Field>
      <Field label="What should it tell the customers?" className="md:col-span-2" hint="Write {name} where the customer’s first name belongs. The AI says it in its own words and language, answers questions, and connects the customer to your team when needed.">
        <textarea className="input min-h-28" required minLength={AI_CALL_LIMITS.message.min} maxLength={AI_CALL_LIMITS.message.max} value={value.aiMessage} onChange={(e) => onChange({ ...value, aiMessage: e.target.value })} placeholder="Hello {name}, tomorrow’s Vastu class starts at 6 PM instead of 5 PM. The link stays the same." />
      </Field>
      {value.aiMessage.includes('{') && <p className="small muted m-0 md:col-span-2">Asha gets: “{campaignMessage(value.aiMessage, 'Asha')}”</p>}
      <Field label="Call from (IST)"><Select value={String(dialing.callFrom)} onChange={(e) => onDialing({ ...dialing, callFrom: Number(e.target.value) })} options={hours.slice(0, -1)} /></Field>
      <Field label="Call until (IST)"><Select value={String(dialing.callTo)} onChange={(e) => onDialing({ ...dialing, callTo: Number(e.target.value) })} options={hours.slice(1)} /></Field>
    </div>
  );
}
