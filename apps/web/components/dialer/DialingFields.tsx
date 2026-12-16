'use client';

import { Field, Input, Select } from '@/components/ui';
import { DIALER_LIMITS, HOUR_CHOICES, hourLabel } from '@/lib/dialer';

export interface Dialing { mode: 'preview' | 'predictive'; pacing: number; maxAbandonPct: number; ringSec: number; callFrom: number; callTo: number }
export const DIALING_DEFAULTS: Dialing = { mode: 'preview', pacing: DIALER_LIMITS.pacing.default, maxAbandonPct: DIALER_LIMITS.maxAbandonPct.default, ringSec: DIALER_LIMITS.ringSec.default, callFrom: 10, callTo: 19 };

const hours = HOUR_CHOICES.map((h) => [String(h), hourLabel(h)] as [string, string]);

/** How a campaign dials: preview (the caller presses Call) or predictive (the dialer rings customers and connects answers). */
export function DialingFields({ value, onChange }: { value: Dialing; onChange: (v: Dialing) => void }) {
  const set = (p: Partial<Dialing>) => onChange({ ...value, ...p });
  const L = DIALER_LIMITS;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="How calls are placed" className="md:col-span-2" hint={value.mode === 'predictive' ? 'Needs a dialer provider (set up on this page). Callers press Start and get only answered calls.' : 'Callers see one lead at a time and press Call.'}>
        <Select value={value.mode} onChange={(e) => set({ mode: e.target.value as Dialing['mode'] })} options={[['preview', 'Preview: caller presses Call'], ['predictive', 'Predictive: dialer rings for callers']]} />
      </Field>
      <Field label="Call from (IST)"><Select value={String(value.callFrom)} onChange={(e) => set({ callFrom: Number(e.target.value) })} options={hours.slice(0, -1)} /></Field>
      <Field label="Call until (IST)"><Select value={String(value.callTo)} onChange={(e) => set({ callTo: Number(e.target.value) })} options={hours.slice(1)} /></Field>
      {value.mode === 'predictive' && <>
        <Field label="Lines per caller (max)" hint="The dialer lowers this when many customers answer."><Input type="number" step={0.5} min={L.pacing.min} max={L.pacing.max} value={value.pacing} onChange={(e) => set({ pacing: Number(e.target.value) })} /></Field>
        <Field label="Abandoned calls limit (%)" hint="Above it the dialer rings only one line per caller."><Input type="number" min={L.maxAbandonPct.min} max={L.maxAbandonPct.max} value={value.maxAbandonPct} onChange={(e) => set({ maxAbandonPct: Number(e.target.value) })} /></Field>
        <Field label="Ring for (seconds)"><Input type="number" min={L.ringSec.min} max={L.ringSec.max} value={value.ringSec} onChange={(e) => set({ ringSec: Number(e.target.value) })} /></Field>
      </>}
    </div>
  );
}
