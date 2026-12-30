'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Message, Select } from '@/components/ui';
import { API_URL, apiUpload } from '@/lib/api';
import { drawIcon, iconPng, type IconPlan } from '@/lib/app-icon';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

type From = 'logo' | 'letter' | 'file';

/** The icon of the app, made from the portal's logo, the first letter or a picture. */
export function IconMaker({ org, name, color, hasLogo, hasIcon, onSaved }: { org: string; name: string; color: string; hasLogo: boolean; hasIcon: boolean; onSaved: () => void }) {
  const [from, setFrom] = useState<From>(hasLogo ? 'logo' : 'letter'), [back, setBack] = useState<'white' | 'brand'>(hasLogo ? 'white' : 'brand');
  const [logo, setLogo] = useState<ImageBitmap | null>(null), [file, setFile] = useState<ImageBitmap | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null), [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (hasLogo) fetch(`${API_URL}/portal/v1/${encodeURIComponent(org)}/logo`).then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => createImageBitmap(b)).then(setLogo).catch(() => setFrom('letter')); }, [org, hasLogo]);
  const picture = from === 'logo' ? logo : from === 'file' ? file : null, ready = from === 'letter' || !!picture;
  const plan: IconPlan = { picture, letter: (Array.from(name.trim())[0] ?? 'A').toUpperCase(), back: back === 'brand' ? color : '#ffffff', ink: back === 'brand' ? '#ffffff' : color };
  useEffect(() => { if (ready && canvas.current) drawIcon(canvas.current, 192, plan); });
  const save = async () => {
    setBusy(true); setMsg(null);
    try { for (const n of [192, 512]) await apiUpload(`/api/v1/own-app/icon/${n}`, new Blob([await iconPng(n, plan)], { type: 'application/octet-stream' })); setMsg({ kind: 'notice', text: t('The icon is saved.') }); onSaved(); }
    catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <canvas ref={canvas} width={192} height={192} role="img" aria-label={t('How the icon looks')} className="size-24 shrink-0 rounded-3xl border border-line" />
        <div className="flex min-w-0 flex-1 basis-52 flex-col gap-2">
          <Select aria-label={t('Picture')} value={from} onChange={(e) => setFrom(e.target.value as From)} options={[...(hasLogo ? [['logo', t('Logo of the customer portal')] as [string, string]] : []), ['letter', t('First letter of the name')], ['file', t('Another picture')]]} />
          <Select aria-label={t('Background')} value={back} onChange={(e) => setBack(e.target.value as 'white' | 'brand')} options={[['white', t('White background')], ['brand', t('Brand colour as background')]]} />
          {from === 'file' && <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('Another picture')} className="max-w-full text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { setFile(await createImageBitmap(f)); setMsg(null); } catch { setMsg({ kind: 'error', text: t('This picture could not be read') }); } }} />}
        </div>
      </div>
      <Message kind={msg?.kind ?? 'notice'}>{msg?.text}</Message>
      <div><Button variant={hasIcon ? 'outline' : 'primary'} size="sm" disabled={busy || !ready} onClick={save}>{busy ? t('Saving…') : hasIcon ? t('Change the icon') : t('Use this icon')}</Button></div>
    </div>
  );
}
