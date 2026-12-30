'use client';

import { useEffect, useState } from 'react';
import { previewType } from '@ubos/shared';
import { Button } from '@/components/ui';
import { errorText } from '@/lib/download';
import { canPreview, previewBlob, PREVIEW_MAX } from '@/lib/files';
import { t } from '@/lib/i18n';

/** Shows a picture, sound, video or text inside the window. A PDF opens in its own tab, where the browser reads it. */
export function Preview({ id, name, bytes }: { id: string; name: string; bytes: number }) {
  const [url, setUrl] = useState(''), [text, setText] = useState<string | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const type = previewType(name) ?? '', picture = type.startsWith('image/');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!canPreview(name, bytes)) return <p className="m-0 text-sm text-muted-foreground">{bytes > PREVIEW_MAX && type ? t('This file is too big to show here. Please download it.') : t('This kind of file cannot be shown here. Please download it.')}</p>;
  const show = async () => {
    setBusy(true); setErr('');
    // The tab is opened with the click, otherwise the browser blocks it.
    const tab = type === 'application/pdf' ? window.open('', '_blank') : null;
    try {
      const blob = await previewBlob(id, name);
      if (type === 'application/pdf') { const u = URL.createObjectURL(blob); if (tab) { tab.opener = null; tab.location.href = u; } else window.location.href = u; setTimeout(() => URL.revokeObjectURL(u), 60_000); } else if (type.startsWith('text/')) setText((await blob.text()).slice(0, 200_000)); else setUrl(URL.createObjectURL(blob));
    } catch (e) { tab?.close(); setErr(errorText(e)); }
    setBusy(false);
  };
  if (text !== null) return <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border p-3 text-sm">{text}</pre>;
  if (url && picture) return <img src={url} alt={name} className="max-h-[60vh] max-w-full rounded-md" />;
  if (url && type.startsWith('video/')) return <video src={url} controls className="max-h-[60vh] w-full rounded-md" />;
  if (url) return <audio src={url} controls className="w-full" />;
  return <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => void show()}>{busy ? t('Opening…') : t('Look at it')}</Button>{err && <span className="text-sm text-destructive">{err}</span>}</div>;
}
