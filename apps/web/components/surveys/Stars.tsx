'use client';

import { t } from '@/lib/i18n';

/** Stars to read (no onPick) or to choose from. Choosing works by touch, mouse and keyboard as a normal radio group. */
export function Stars({ value, onPick, name = 'stars', label }: { value: number | null; onPick?: (n: number) => void; name?: string; label?: string }) {
  const tone = (n: number) => (n <= (value ?? 0) ? 'text-amber-500' : 'text-muted-foreground/40');
  if (!onPick) return <span role="img" aria-label={t('{n} of 5 stars', { n: value ?? 0 })} className="whitespace-nowrap">{[1, 2, 3, 4, 5].map((n) => <span key={n} className={tone(n)}>★</span>)}</span>;
  return (
    <span role="radiogroup" aria-label={label} className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} className={`cursor-pointer rounded px-1 text-4xl leading-none focus-within:ring-2 focus-within:ring-ring ${tone(n)}`}>
          <input type="radio" name={name} value={n} checked={value === n} onChange={() => onPick(n)} className="sr-only" aria-label={t('{n} of 5 stars', { n })} />★
        </label>
      ))}
    </span>
  );
}
