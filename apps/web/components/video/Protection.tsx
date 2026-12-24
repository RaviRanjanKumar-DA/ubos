'use client';

import { useState } from 'react';
import type { VideoProtection } from '@ubos/shared';
import { Card, Message } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

const CHOICES: { key: keyof VideoProtection; label: string; hint: string }[] = [
  { key: 'watermark', label: 'Show the student’s name on the video', hint: 'Name, last digits of the mobile and customer number move over the picture. Whoever records the screen records their own name too.' },
  { key: 'oneScreen', label: 'One student, one screen at a time', hint: 'Opening a video on a second phone or computer stops it on the first. This stops people from sharing one sign-in. It works for uploaded videos and Zoom recordings.' },
  { key: 'ownOnly', label: 'Allow uploaded videos only', hint: 'Nobody in your team can add a YouTube, Drive or other link any more, because videos there can be downloaded with free tools. Links that are already in a course stay until you replace them.' },
];

/** What keeps the class videos of this business line from being copied (8.17). */
export function Protection() {
  const { data, error, refetch } = useApi<VideoProtection & { outside: number }>('/api/v1/videos/protection');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = async (body: Partial<VideoProtection>) => {
    setBusy(true); setErr('');
    try { await api('/api/v1/videos/protection', { method: 'PATCH', body }); await refetch(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not save')); }
    setBusy(false);
  };
  if (!data) return error ? <Message kind="error">{error.message}</Message> : <Card>{t('Loading…')}</Card>;
  return (
    <Card title={t('Keep videos from being copied')}>
      <Message kind="error">{err}</Message>
      <div className="flex flex-col gap-4">
        {CHOICES.map((c) => (
          <label key={c.key} className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="mt-1" checked={data[c.key]} disabled={busy} onChange={(e) => set({ [c.key]: e.target.checked })} />
            <span className="text-sm"><b className="block font-semibold">{t(c.label)}</b><span className="text-muted-foreground">{t(c.hint)}</span></span>
          </label>
        ))}
        <div className="border-0 border-t border-solid border-border pt-4 text-sm">
          <b className="block font-semibold">{t('Always on')}</b>
          <span className="text-muted-foreground">{t('Uploaded videos are stored encrypted and have no download button. Their address works only in the browser where the student opened them, so a copied link or a download program gets nothing. Nobody can load them much faster than they can be watched. This holds for your team too.')}</span>
        </div>
        {data.outside > 0 && <Message kind="notice">{t('{n} of your videos play from YouTube, Drive or another site. There UBOS shows the name, but the address itself can be copied. Upload the file for full protection.', { n: data.outside })}</Message>}
        <p className="m-0 text-xs text-muted-foreground">{t('No app can fully stop someone from filming the screen with another phone. The name on the video tells you who it was.')}</p>
      </div>
    </Card>
  );
}
