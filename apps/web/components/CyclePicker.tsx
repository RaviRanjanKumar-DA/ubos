import { BILLING_CYCLE, BILLING_CYCLES, type BillingCycle } from '@ubos/shared';

/** Monthly, quarterly or yearly payment of licences, with what a longer period saves. */
export function CyclePicker({ value, onChange, saves }: { value: BillingCycle; onChange: (c: BillingCycle) => void; saves?: (c: BillingCycle) => number }) {
  return (
    <div role="group" aria-label="Billing period" className="flex w-fit max-w-full flex-wrap overflow-hidden rounded-lg border border-[var(--line)]">
      {BILLING_CYCLES.map((c) => (
        <button type="button" key={c} aria-pressed={value === c} className={`btn sm ${value === c ? '' : 'ghost'}`} style={{ borderRadius: 0 }} onClick={() => onChange(c)}>
          {BILLING_CYCLE[c].label}{saves && saves(c) > 0 ? ` (save ${saves(c)}%)` : ''}
        </button>
      ))}
    </div>
  );
}
