'use client';

import { useId, useState } from 'react';
import { COMMUNITY } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { portalApi } from '@/lib/portal';
import { shrink } from '@/lib/shrink-photo';
import { failText, inside, type ChallengeRow, type Place } from './types';

/** Writes a post, or with `challenge` the check-in of today. The photo is made small here, which also drops where it was taken. */
export function Composer({ place, challenge, canMail, onDone, onCancel }: { place: Place; challenge?: ChallengeRow; canMail?: boolean; onDone: () => void; onCancel?: () => void }) {
  const box = useId(), [text, setText] = useState(''), [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null), [mailAll, setMailAll] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const drop = () => { if (photo) URL.revokeObjectURL(photo.url); setPhoto(null); };
  const choose = async (f: File) => { setErr(''); try { const blob = await shrink(f, 1600); drop(); setPhoto({ blob, url: URL.createObjectURL(blob) }); } catch (e) { setErr(failText(e)); } };
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const photoId = photo ? (await portalApi<{ id: string }>(place.org, inside(place, '/photos'), { method: 'POST', file: photo.blob })).id : null;
      await portalApi(place.org, inside(place, '/posts'), { method: 'POST', body: { text, photoId, ...(challenge ? { challengeId: challenge.id } : {}), ...(canMail ? { mailAll } : {}) } });
      setText(''); drop(); setMailAll(false); onDone();
    } catch (x) { setErr(failText(x)); }
    setBusy(false);
  };
  return (
    <form onSubmit={send} className="mb-4 rounded-lg border border-solid border-border p-3">
      {err && <div className="error" role="alert">{err}</div>}
      <label htmlFor={box} className="mb-1 block text-sm font-medium">{challenge ? t('Your check-in for today') : t('Write to everybody')}</label>
      <textarea id={box} className="input" rows={challenge ? 2 : 3} maxLength={COMMUNITY.textMax} value={text} onChange={(e) => setText(e.target.value)} placeholder={challenge ? t('How did it go?') : t('Share something, or ask a question')} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {photo && <div className="mt-2 flex items-start gap-2"><img src={photo.url} alt={t('The photo you chose')} className="h-24 w-auto rounded" /><button type="button" className="link-btn" onClick={drop}>{t('Remove')}</button></div>}
      {canMail && <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={mailAll} onChange={(e) => setMailAll(e.target.checked)} />{t('Also send it to the members by email')}</label>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="btn sm" disabled={busy || (!text.trim() && !photo) || (challenge?.needsPhoto && !photo)}>{busy ? t('Sending…') : challenge ? t('Check in') : t('Post it')}</button>
        <label className="btn sm outline cursor-pointer">{photo ? t('Another photo') : t('Add a photo')}<input type="file" className="sr-only" accept="image/*" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) choose(f); }} /></label>
        {onCancel && <button type="button" className="btn sm ghost" onClick={onCancel}>{t('Not now')}</button>}
        {challenge?.needsPhoto && !photo && <span className="text-sm text-muted-foreground">{t('This challenge asks for a photo.')}</span>}
      </div>
    </form>
  );
}
