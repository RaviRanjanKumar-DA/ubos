'use client';

import { voiceOptions } from '@/lib/ai-calling';

/** The voices as cards, women and men apart, each with what it suits. */
export function VoicePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid gap-3" role="radiogroup" aria-label="Voice">
      {([['female', 'Female voices'], ['male', 'Male voices']] as const).map(([g, title]) => (
        <div key={g}>
          <p className="small muted m-0 mb-1">{title}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {voiceOptions(g).map((v) => (
              <button key={v.value} type="button" role="radio" aria-checked={value === v.value} onClick={() => onChange(v.value)} className={`cursor-pointer rounded-md font-sans border px-3 py-2 text-left ${value === v.value ? 'border-brand bg-brand-50' : 'border-input bg-transparent'}`}>
                <b className="block text-sm">{v.label}</b><span className="text-xs text-muted-foreground">{v.fits}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
