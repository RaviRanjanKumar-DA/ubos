'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { t } from '@/lib/i18n';

/** A public link with ways to pass it on. */
export function ShareJob({ url, text }: { url: string; text: string }) {
  const [copied, setCopied] = useState(false), all = `${text}\n${url}`;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <a href={url} target="_blank" rel="noreferrer" className="min-w-0 break-all">{url}</a>
      <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true), () => undefined)}>{copied ? t('Copied') : t('Copy link')}</Button>
      <a className="btn sm outline" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(all)}`}>{t('Send on WhatsApp')}</a>
    </div>
  );
}
