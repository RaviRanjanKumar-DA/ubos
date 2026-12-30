'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { KIND, SHOWN, size, type Msg } from '@/lib/chats';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

/** A photo, voice message or file of a chat. Photos open by themselves (`auto`), the rest on a press. */
export function ChatFile({ chatId, m, auto, workspace }: { chatId: string; m: Msg; auto: boolean; workspace?: string | null }) {
  const f = m.file!, how = SHOWN[f.type ?? ''], [url, setUrl] = useState<string | null>(null), [err, setErr] = useState('');
  const load = useCallback(async () => { const b = await api<Blob>(`/api/v1/conversations/${chatId}/messages/${m.id}/file`, workspace ? { workspace } : {}); return URL.createObjectURL(new Blob([b], { type: how ? f.type! : 'application/octet-stream' })); }, [chatId, m.id, workspace, how, f.type]);
  useEffect(() => {
    if (!auto || how !== 'image' || f.state !== 'stored') return;
    let on = true, made = '';
    load().then((u) => { made = u; if (on) setUrl(u); else URL.revokeObjectURL(u); }, () => undefined);
    return () => { on = false; if (made) URL.revokeObjectURL(made); };
  }, [auto, how, f.state, load]);
  const open = () => load().then(setUrl, (e) => setErr(errorText(e)));
  const save = () => (url ? Promise.resolve(url) : load()).then((u) => { const a = document.createElement('a'); a.href = u; a.download = f.name ?? `${m.type}.${(f.type ?? 'application/bin').split('/')[1].replace('jpeg', 'jpg').replace('octet-stream', 'bin')}`; a.click(); }, (e) => setErr(errorText(e)));
  const label = f.name ?? t(KIND[m.type] ?? 'File');
  if (f.state === 'waiting') return <div className="text-xs text-muted-foreground">{t('{file} is being copied from WhatsApp…', { file: label })}</div>;
  if (f.state !== 'stored') return <div className="text-xs text-muted-foreground">{f.state === 'too_big' ? t('{file} is too big to show here. Open it in the WhatsApp app.', { file: label }) : t('{file} is no longer here.', { file: label })}</div>;
  return (
    <div className="flex flex-col gap-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && how === 'image' && <img src={url} alt={m.body ?? label} className="max-h-72 max-w-full rounded-md object-contain" />}
      {url && how === 'audio' && <audio src={url} controls className="max-w-full" />}
      {url && how === 'video' && <video src={url} controls className="max-h-72 max-w-full rounded-md" />}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {!(url && how === 'image') && <span className="break-all">{label} <span className="text-muted-foreground">{size(f.bytes)}</span></span>}
        {how && !url && <Button size="sm" variant="outline" onClick={() => void open()}>{t(how === 'image' ? 'Show' : 'Play')}</Button>}
        <Button size="sm" variant="ghost" onClick={() => void save()}>{t('Save')}</Button>
      </div>
      {err && <div className="text-xs text-bad">{err}</div>}
    </div>
  );
}
