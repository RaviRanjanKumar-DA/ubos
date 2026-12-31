'use client';

import type { Opt } from '@/lib/calling';

/** Several choices as buttons (callers, stages, sources …). */
export function Pick({ label, options, value, onChange, hint }: { label: string; options: Opt[]; value: string[]; onChange: (v: string[]) => void; hint?: string }) {
  if (!options.length) return null;
  return (
    <div className="field" role="group" aria-label={label}>
      <label>{label}</label>
      <div className="chips">
        {options.map((o) => (
          <button type="button" key={o.value} className={`chip ${value.includes(o.value) ? 'on' : ''}`} aria-pressed={value.includes(o.value)} onClick={() => onChange(value.includes(o.value) ? value.filter((x) => x !== o.value) : [...value, o.value])}>{o.label}</button>
        ))}
      </div>
      {hint && <span className="small muted">{hint}</span>}
    </div>
  );
}
