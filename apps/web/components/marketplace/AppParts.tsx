'use client';

import type { AppSettingDef } from '@ubos/shared';
import { Field, Input, Select } from '@/components/ui';
import type { Named } from '@/lib/marketplace';

/** The app's coloured initial (apps bring no picture files, so nothing is uploaded or fetched). */
export function AppIcon({ name, color, size = 44 }: { name: string; color: string; size?: number }) {
  return <span className="inline-flex shrink-0 items-center justify-center rounded-xl font-bold text-white" style={{ background: color, width: size, height: size, fontSize: size * 0.42 }} aria-hidden>{name.slice(0, 1).toUpperCase()}</span>;
}

/** What an app may do, in plain words (consent screen and installed list). */
export function Permissions({ scopes, events, empty = 'Nothing: it only shows on screen.' }: { scopes: Named[]; events: Named[]; empty?: string }) {
  if (!scopes.length && !events.length) return <p className="small muted m-0">{empty}</p>;
  return (
    <ul className="m-0 grid gap-1 pl-5">
      {scopes.map((s) => <li key={s.key}>{s.text} <span className="small muted">({s.key})</span></li>)}
      {events.map((e) => <li key={e.key}>Is told when: {e.text.toLowerCase()}</li>)}
    </ul>
  );
}

/** The settings an app asks for. Secret values are never shown again: leave them empty to keep the saved one. */
export function AppSettingsFields({ defs, values, onChange, secretsSet = [] }: { defs: AppSettingDef[]; values: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; secretsSet?: string[] }) {
  if (!defs.length) return null;
  const set = (k: string, v: unknown) => onChange({ ...values, [k]: v });
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {defs.map((d) => d.type === 'checkbox'
        ? <label key={d.key} className="flex items-center gap-2"><input type="checkbox" checked={values[d.key] === true} onChange={(e) => set(d.key, e.target.checked)} /> {d.label}</label>
        : (
          <Field key={d.key} label={<>{d.label}{d.required && ' *'}</>} hint={d.help}>
            {d.type === 'select'
              ? <Select value={String(values[d.key] ?? '')} onChange={(e) => set(d.key, e.target.value)} options={[['', 'Choose…'], ...(d.options ?? []).map((o): [string, string] => [o, o])]} />
              : <Input type={d.type === 'secret' ? 'password' : 'text'} autoComplete="off" value={String(values[d.key] ?? '')} placeholder={d.type === 'secret' && secretsSet.includes(d.key) ? 'Saved. Leave empty to keep it.' : ''} onChange={(e) => set(d.key, e.target.value)} />}
          </Field>
        ))}
    </div>
  );
}
