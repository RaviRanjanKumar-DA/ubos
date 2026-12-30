'use client';

import { useState } from 'react';

/** The big photo, and the others to choose from. */
export function ProductPhotos({ urls, name }: { urls: string[]; name: string }) {
  const [at, setAt] = useState(0);
  return (
    <div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {urls.length ? <img src={urls[at] ?? urls[0]} alt={name} className="block aspect-square w-full rounded-xl bg-neutral-100 object-contain" /> : <NoPhoto name={name} />}
      {urls.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {urls.map((u, i) => <button key={u} type="button" aria-label={`${name}, ${i + 1}`} aria-pressed={i === at} onClick={() => setAt(i)} className={`cursor-pointer rounded-lg border-2 border-solid bg-white p-0.5 ${i === at ? 'border-[var(--shop)]' : 'border-neutral-200'}`}><img src={u} alt="" loading="lazy" className="block h-16 w-16 rounded object-cover" /></button>)}
        </div>
      )}
    </div>
  );
}
/** Stands in for a missing photo: the first letters on a quiet ground. */
export const NoPhoto = ({ name }: { name: string }) => <div aria-hidden className="flex aspect-square w-full items-center justify-center rounded-xl bg-neutral-100 text-4xl font-bold text-neutral-400">{name.trim().slice(0, 2).toUpperCase()}</div>;
