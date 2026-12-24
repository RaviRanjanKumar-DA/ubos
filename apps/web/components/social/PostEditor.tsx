'use client';

import { useEffect, useRef, useState } from 'react';
import { NETWORKS, postProblem, postText, SOCIAL, type Network, type PostProblem } from '@ubos/shared';
import { Badge, Button, Card, Field, Input, Message } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { fromIstInput, toIstInput } from '@/lib/ist';
import { shrink } from '@/lib/shrink-photo';
import { photoSrc, social, SOCIAL_API, type Photo, type SocialData, type SocialPost } from '@/lib/social';
import { Ideas } from './Ideas';

export interface Draft { id: string | null; text: string; link: string; photoIds: string[]; at: string; targets: string[] }
export const toDraft = (p: SocialPost, copy: boolean): Draft => ({ id: copy ? null : p.id, text: p.text, link: p.link ?? '', photoIds: p.photoIds, at: p.publishAt && !copy ? toIstInput(new Date(p.publishAt)) : '', targets: p.targets.map((x) => `${x.network}:${x.accountId ?? ''}`) });

const PROBLEM: Record<PostProblem, string> = {
  empty: 'Write something or add a photo', photo_needed: 'Instagram needs at least one photo', too_long: 'The text is too long', too_many_tags: 'Instagram takes at most 30 hashtags',
  too_many_photos: 'Too many photos', photo_shape: 'Instagram takes photos between 4:5 (tall) and 1.91:1 (wide)', photo_small: 'A photo is too small for Instagram (at least 320 pixels wide)',
};

/** Writes one post for several networks and says at once what a network would refuse. */
export function PostEditor({ d, draft, onClose, onSaved }: { d: SocialData; draft: Draft; onClose: () => void; onSaved: (text: string) => void }) {
  const [f, setF] = useState(draft), [photos, setPhotos] = useState<Photo[]>([]), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const ids = draft.photoIds;
    if (ids.length) api<Photo[]>(`${SOCIAL_API}/photos?ids=${ids.join(',')}`).then((r) => setPhotos(ids.map((id) => r.find((x) => x.id === id)).filter((x): x is Photo => !!x))).catch((e) => setError(errorText(e)));
  }, [draft]);

  const active = d.accounts.filter((a) => a.status === 'active');
  const places = [...active.map((a) => ({ key: `${a.network}:${a.id}`, network: a.network, name: a.name })), ...(Object.keys(NETWORKS) as Network[]).map((n) => ({ key: `${n}:`, network: n, name: t('remind me, I post by hand') }))];
  const chosen = places.filter((p) => f.targets.includes(p.key)), networks = [...new Set(chosen.map((p) => p.network))];
  const post = { text: f.text, link: f.link, photos }, problems = networks.map((n) => [n, postProblem(n, post)] as const).filter(([, why]) => why);
  const toggle = (key: string) => setF({ ...f, targets: f.targets.includes(key) ? f.targets.filter((x) => x !== key) : [...f.targets, key] });

  const add = async (files: FileList | null) => {
    setError(''); setBusy('photo');
    try {
      for (const one of [...(files ?? [])].slice(0, SOCIAL.photos - photos.length)) {
        const p = await apiUpload<Photo>(`${SOCIAL_API}/photos`, await shrink(one, 1440));
        setPhotos((x) => [...x, p]);
      }
    } catch (x) { setError(errorText(x)); }
    if (file.current) file.current.value = '';
    setBusy('');
  };
  const save = async (how: 'draft' | 'time' | 'now') => {
    setBusy(how); setError('');
    const body = { text: f.text, link: f.link.trim(), photoIds: photos.map((p) => p.id), publishAt: how === 'time' ? fromIstInput(f.at).toISOString() : null, now: how === 'now', targets: chosen.map((p) => ({ network: p.network, accountId: p.key.split(':')[1] || null })) };
    try { await social(f.id ? `/posts/${f.id}` : '/posts', f.id ? 'PUT' : 'POST', body); onSaved(how === 'draft' ? t('Draft saved.') : how === 'now' ? t('It goes out within a minute.') : t('Planned.')); } catch (x) { setError(errorText(x)); setBusy(''); }
  };
  const stop = !!busy || !chosen.length, blocked = stop || !!problems.length;

  return (
    <Card title={f.id ? t('Edit post') : t('New post')} actions={<Button variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
      <div className="flex flex-col gap-4">
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-medium">{t('Where to post')}</legend>
          {places.map((p) => <label key={p.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.targets.includes(p.key)} onChange={() => toggle(p.key)} /><b>{NETWORKS[p.network].label}</b><span className="min-w-0 break-words text-muted-foreground">{p.name}</span></label>)}
        </fieldset>
        {d.aiOn && <Ideas onPick={(text) => setF((x) => ({ ...x, text }))} />}
        <Field label={t('Text')}><textarea className="input" rows={7} maxLength={SOCIAL.text} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
        {!!networks.length && <div className="flex flex-wrap gap-2">{networks.map((n) => { const used = [...postText(n, post)].length; return <Badge key={n} tone={used > NETWORKS[n].text ? 'bad' : 'grey'}>{NETWORKS[n].label} {used.toLocaleString('en-IN')} / {NETWORKS[n].text.toLocaleString('en-IN')}</Badge>; })}</div>}
        <Field label={t('Link (optional)')} hint={networks.includes('instagram') ? t('Links in an Instagram text cannot be tapped.') : undefined}><Input type="url" placeholder="https://" value={f.link} maxLength={500} onChange={(e) => setF({ ...f, link: e.target.value })} /></Field>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {photos.map((p, i) => (
              <div key={p.id} className="flex flex-col items-center gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoSrc(p.id)} alt={t('Photo {n}', { n: i + 1 })} className="size-24 rounded object-cover" />
                <Button size="sm" variant="ghost" onClick={() => setPhotos(photos.filter((x) => x.id !== p.id))}>{t('Remove')}</Button>
              </div>
            ))}
          </div>
          <input ref={file} type="file" accept="image/*" multiple hidden aria-label={t('Add photos')} onChange={(e) => void add(e.target.files)} />
          <div><Button variant="outline" disabled={!!busy || photos.length >= SOCIAL.photos} onClick={() => file.current?.click()}>{busy === 'photo' ? t('Uploading…') : t('Add photos')}</Button></div>
        </div>
        {(f.text.trim() || !!photos.length) && problems.map(([n, why]) => <Message key={n} kind="error">{NETWORKS[n].label}: {t(PROBLEM[why!])}</Message>)}
        <Message kind="error">{error}</Message>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('Day and time (India time)')}><Input type="datetime-local" value={f.at} min={toIstInput(new Date())} onChange={(e) => setF({ ...f, at: e.target.value })} /></Field>
          <Button disabled={blocked || !f.at} onClick={() => void save('time')}>{t('Plan it')}</Button>
          <Button variant="outline" disabled={blocked} onClick={() => void save('now')}>{t('Post now')}</Button>
          <Button variant="ghost" disabled={stop} onClick={() => void save('draft')}>{t('Save as draft')}</Button>
        </div>
      </div>
    </Card>
  );
}
