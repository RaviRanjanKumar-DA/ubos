'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { STORE } from '@/lib/store';

/** A product photo as the team sees it, also while the store is closed. */
export function TeamPhoto({ product, photo, alt }: { product: string; photo: string; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let made = '', off = false;
    api<Blob>(`${STORE}/products/${product}/photos/${photo}`).then((b) => { if (!off) setUrl(made = URL.createObjectURL(b)); }).catch(() => undefined);
    return () => { off = true; if (made) URL.revokeObjectURL(made); };
  }, [product, photo]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={alt} className="block h-24 w-24 rounded-lg bg-secondary object-cover" /> : <span className="flex h-24 w-24 items-center justify-center rounded-lg bg-secondary text-xs">{t('Loading…')}</span>;
}
