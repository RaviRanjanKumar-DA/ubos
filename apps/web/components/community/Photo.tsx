'use client';

import { useEffect, useRef, useState } from 'react';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { photoPath, type Place } from './types';

/** A photo behind the sign-in, fetched only when it comes near the screen. */
export function Photo({ place, id }: { place: Place; id: string }) {
  const box = useRef<HTMLDivElement>(null), [url, setUrl] = useState(''), [bad, setBad] = useState(false);
  const { org } = place, path = photoPath(place, id);
  useEffect(() => {
    let made = '', off = false;
    const look = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      look.disconnect();
      portalApi<Blob>(org, path, { blob: true }).then((b) => { if (off) return; made = URL.createObjectURL(b); setUrl(made); }).catch(() => setBad(true));
    }, { rootMargin: '400px' });
    if (box.current) look.observe(box.current);
    return () => { off = true; look.disconnect(); if (made) URL.revokeObjectURL(made); };
  }, [org, path]);
  // eslint-disable-next-line @next/next/no-img-element
  return <div ref={box} className={`mt-2 ${url ? '' : 'flex h-40 items-center justify-center rounded-lg bg-secondary text-sm text-muted-foreground'}`}>{url ? <img src={url} alt={t('Photo in this post')} className="block h-auto max-h-[32rem] max-w-full rounded-lg" /> : bad ? t('The photo could not be loaded') : t('Loading…')}</div>;
}
