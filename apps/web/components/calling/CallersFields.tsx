'use client';

import { Field, Input, Select } from '@/components/ui';
import { ASSIGN_MODES, BULK_CALL_LIMITS, STICKY_BY, pairs, today, type AssignMode, type CallersForm, type Opt } from '@/lib/calling';
import { Pick } from './Pick';

const NOTE: Record<AssignMode, string> = {
  sticky: 'Every customer belongs to one caller, who also gets the retries, the follow-ups and the customer’s missed calls.',
  shared: 'Whoever is free takes the next customer. A caller sees a customer only while that call is open.',
  access: 'Callers receive only leads they can already open, so include the owners or their managers.',
};

/** Who calls: the callers, temporary helpers, and whether a customer stays with one person. */
export function CallersFields({ users, value, onChange }: { users: Opt[]; value: CallersForm; onChange: (v: CallersForm) => void }) {
  const set = (p: Partial<CallersForm>) => onChange({ ...value, ...p });
  const L = BULK_CALL_LIMITS.stickyWaitMin;
  const helpers = value.tempAgentIds.length > 0;
  return (
    <>
      <Field label="Who gets which customer" hint={NOTE[value.assignMode]} className="mb-3">
        <Select value={value.assignMode} onChange={(e) => set({ assignMode: e.target.value as AssignMode })} options={pairs(ASSIGN_MODES).sort(([a], [b]) => Number(a === 'access') - Number(b === 'access'))} />
      </Field>
      <Pick label="Callers" options={users} value={value.agentIds} onChange={(agentIds) => set({ agentIds, tempAgentIds: value.tempAgentIds.filter((id) => agentIds.includes(id)) })} />
      <Pick label="Which of them are temporary?" options={users.filter((u) => value.agentIds.includes(u.value))} value={value.tempAgentIds} onChange={(tempAgentIds) => set({ tempAgentIds })} hint="Temporary callers see a customer only while the call is open, and never keep one." />
      <div className="grid gap-3 md:grid-cols-2">
        {helpers && <Field label="Temporary callers’ last day" hint="Empty: as long as the campaign runs."><Input type="date" min={today()} value={value.tempUntil} onChange={(e) => set({ tempUntil: e.target.value })} /></Field>}
        {value.assignMode === 'sticky' && <Field label="A customer goes to"><Select value={value.stickyBy} onChange={(e) => set({ stickyBy: e.target.value as CallersForm['stickyBy'] })} options={pairs(STICKY_BY)} /></Field>}
        {value.assignMode === 'sticky' && <Field label="Others may call after (minutes)" hint={helpers ? 'Needed with temporary callers: they step in when a caller took no call for this long.' : 'When a caller took no call for this long. Empty: never.'}><Input type="number" min={L.min} max={L.max} required={helpers} value={value.stickyWaitMin} placeholder={helpers ? String(L.default) : ''} onChange={(e) => set({ stickyWaitMin: e.target.value })} /></Field>}
      </div>
    </>
  );
}
