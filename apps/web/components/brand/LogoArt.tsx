'use client';

import { useEffect, useState } from 'react';
import type { LogoInk, LogoSpec } from '@ubos/shared';
import { drawLogo, svgUrl } from '@/lib/brand';

/** A logo drawn from its choices. Shown as a picture, so nothing inside it can run. */
export function LogoArt({ spec, ink = 'color', className }: { spec: LogoSpec; ink?: LogoInk; className?: string }) {
  const [url, setUrl] = useState('');
  const key = JSON.stringify(spec);
  useEffect(() => { let on = true; drawLogo(JSON.parse(key), ink).then((r) => { if (on) setUrl(svgUrl(r.svg)); }).catch(() => undefined); return () => { on = false; }; }, [key, ink]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={spec.name} className={className ?? 'h-full w-full object-contain'} /> : <div className={className ?? 'h-full w-full'} aria-hidden />;
}
