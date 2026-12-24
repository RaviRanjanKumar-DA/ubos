'use client';

import { useState } from 'react';
import { pictureSrc } from '@ubos/shared';
import { Button } from '@/components/ui';
import { API_URL } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { uploadPicture } from '@/lib/website-admin';

/** Upload, see and remove one picture. */
export function PictureInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setErr(''); setBusy(true);
    try { onChange(await uploadPicture(file)); } catch (e) { setErr(t(errorText(e))); }
    setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {value && <img src={pictureSrc(value, API_URL)} alt="" className="h-14 w-20 rounded border border-solid border-border object-cover" />}
      <label className="cursor-pointer text-sm underline focus-within:outline-2">{busy ? t('Uploading…') : value ? t('Change picture') : `+ ${label}`}<input type="file" aria-label={label} accept="image/png,image/jpeg,image/webp" disabled={busy} className="sr-only" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
      {value && <Button size="sm" variant="ghost" onClick={() => onChange('')}>{t('Remove')}</Button>}
      {err && <span className="text-sm text-destructive" role="alert">{err}</span>}
    </div>
  );
}
