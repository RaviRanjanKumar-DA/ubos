'use client';

import { Field, Input, Select } from '@/components/ui';
import { DIALER_LIMITS, HOUR_CHOICES, hourLabel } from '@/lib/dialer';
import { BULK_CALL_LIMITS, type CallOptions, type Dialing } from '@/lib/calling';

const hours = HOUR_CHOICES.map((h) => [String(h), hourLabel(h)] as [string, string]);

const HINT: Record<Dialing['mode'], string> = {
  preview: 'Callers see one customer at a time and press Call: from their own SIM, the phone app or cloud calling.',
  cloud: 'UBOS rings the caller’s phone, connects the customer, and starts the next call by itself once the outcome is saved.',
  predictive: 'Needs a dialer provider (set up on this page). Callers press Start and get only answered calls.',
  ai: 'An AI caller rings the customers. No people are needed.',
};

/** How a campaign places its calls: by hand, one automatic cloud call after another, or predictive. */
export function DialingFields({ value, cloud, onChange }: { value: Dialing; cloud: CallOptions['cloud']; onChange: (v: Dialing) => void }) {
  const set = (p: Partial<Dialing>) => onChange({ ...value, ...p });
  const L = DIALER_LIMITS;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="How calls are placed" className="md:col-span-2" hint={HINT[value.mode]}>
        <Select value={value.mode} onChange={(e) => set({ mode: e.target.value as Dialing['mode'] })} options={[['preview', 'Manual: the caller presses Call'], ['cloud', 'Cloud: one call after another'], ['predictive', 'Cloud, predictive: only answered calls']]} />
      </Field>
      {value.mode === 'cloud' && <p className={`small m-0 md:col-span-2 ${cloud.ready ? 'muted' : 'text-bad'}`}>{cloud.ready ? `Calls go through ${cloud.name}.` : cloud.missing ? `${cloud.name}: ${cloud.missing}.` : 'Cloud calling is not connected yet. Connect CallerDesk, Exotel or another provider under Automation & Apps → Integrations, or ask UBOS for UBOS Calling.'}</p>}
      <Field label="Call from (IST)"><Select value={String(value.callFrom)} onChange={(e) => set({ callFrom: Number(e.target.value) })} options={hours.slice(0, -1)} /></Field>
      <Field label="Call until (IST)"><Select value={String(value.callTo)} onChange={(e) => set({ callTo: Number(e.target.value) })} options={hours.slice(1)} /></Field>
      {value.mode === 'cloud' && <Field label="Pause between calls (seconds)" hint="Time to breathe before the next phone rings."><Input type="number" min={BULK_CALL_LIMITS.wrapSec.min} max={BULK_CALL_LIMITS.wrapSec.max} value={value.wrapSec} onChange={(e) => set({ wrapSec: Number(e.target.value) })} /></Field>}
      {value.mode === 'predictive' && <>
        <Field label="Lines per caller (max)" hint="The dialer lowers this when many customers answer."><Input type="number" step={0.5} min={L.pacing.min} max={L.pacing.max} value={value.pacing} onChange={(e) => set({ pacing: Number(e.target.value) })} /></Field>
        <Field label="Abandoned calls limit (%)" hint="Above it the dialer rings only one line per caller."><Input type="number" min={L.maxAbandonPct.min} max={L.maxAbandonPct.max} value={value.maxAbandonPct} onChange={(e) => set({ maxAbandonPct: Number(e.target.value) })} /></Field>
        <Field label="Ring for (seconds)"><Input type="number" min={L.ringSec.min} max={L.ringSec.max} value={value.ringSec} onChange={(e) => set({ ringSec: Number(e.target.value) })} /></Field>
      </>}
    </div>
  );
}
