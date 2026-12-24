'use client';

import { useState } from 'react';
import { NETWORKS, postText } from '@ubos/shared';
import { askConfirm, askText } from '@/components/Dialogs';
import { Badge, Button } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { isOut, photoSrc, social, STATE_TEXT, STATE_TONE, type PostTarget, type SocialPost } from '@/lib/social';

export type Say = (m: { kind: 'notice' | 'error'; text: string }) => void;

/** One post with where it goes, what became of it, and what can still be done. */
export function PostCard({ p, names, onEdit, onCopy, onDone }: { p: SocialPost; names: Map<string, string>; onEdit: () => void; onCopy: () => void; onDone: Say }) {
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); try { await job(); onDone({ kind: 'notice', text: ok }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const remove = async () => { if (await askConfirm(t('Delete this post?'))) await run(() => social(`/posts/${p.id}`, 'DELETE'), t('Deleted.')); };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
      <div className="flex gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {p.photoIds[0] && <img src={photoSrc(p.photoIds[0])} alt="" className="size-16 shrink-0 rounded object-cover" />}
        <div className="min-w-0 flex-1">
          <div className="text-muted-foreground">{p.publishAt ? istWhen(p.publishAt) : t('Draft')}{p.photoIds.length > 1 && ` · ${t('{n} photos', { n: p.photoIds.length })}`}</div>
          <div className="line-clamp-3 whitespace-pre-wrap break-words">{p.text || '…'}</div>
        </div>
      </div>
      {p.targets.map((x) => <TargetRow key={x.id} x={x} p={p} name={x.accountId ? names.get(x.accountId) : undefined} busy={busy} run={run} />)}
      <div className="flex flex-wrap gap-2">
        {!isOut(p) && <Button size="sm" variant="outline" onClick={onEdit}>{t('Edit')}</Button>}
        <Button size="sm" variant="outline" onClick={onCopy}>{t('Make a copy')}</Button>
        {!isOut(p) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove()}>{t('Delete')}</Button>}
      </div>
    </div>
  );
}

function TargetRow({ x, p, name, busy, run }: { x: PostTarget; p: SocialPost; name?: string; busy: boolean; run: (job: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const act = (a: string, ok: string, url = '') => void run(() => social(`/targets/${x.id}`, 'POST', { act: a, url }), ok);
  const posted = async () => { const url = await askText(t('Link of the post (optional)')); if (url !== null) act('posted', t('Marked as posted.'), url.trim()); };
  const copy = () => void run(() => navigator.clipboard.writeText(postText(x.network, { text: p.text, link: p.link, photos: p.photoIds.map(() => ({ width: 1, height: 1 })) })), t('Text copied.'));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={STATE_TONE[x.state]}>{NETWORKS[x.network].label} · {p.publishAt ? t(STATE_TEXT[x.state]) : t('Draft')}</Badge>
      {name && <span className="text-muted-foreground">{name}</span>}
      {x.url && <a href={x.url} target="_blank" rel="noopener noreferrer">{t('Open')}</a>}
      {x.error && <span className="min-w-0 break-words text-bad">{t(x.error)}</span>}
      {x.state === 'todo' && <><Button size="sm" variant="outline" onClick={copy}>{t('Copy the text')}</Button>{p.photoIds.map((id, i) => <a key={id} href={photoSrc(id)} target="_blank" rel="noopener noreferrer">{t('Photo {n}', { n: i + 1 })}</a>)}</>}
      {(x.state === 'todo' || x.state === 'unsure') && <Button size="sm" disabled={busy} onClick={() => void posted()}>{x.state === 'todo' ? t('I have posted it') : t('It is there')}</Button>}
      {x.state === 'unsure' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act('not_there', t('Saved. You can try again now.'))}>{t('It is not there')}</Button>}
      {x.state === 'failed' && <Button size="sm" disabled={busy} onClick={() => act('again', t('It goes out within a minute.'))}>{t('Try again now')}</Button>}
    </div>
  );
}
