'use client';

import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { REVIEWS_API, reviewsApi, type ReviewPlace, type ReviewsView, type Say } from '@/lib/reviews';

/** The connected Google Business Profile, and which of its businesses belongs to this business line. */
export function GoogleProfile({ d, onDone }: { d: ReviewsView; onDone: Say }) {
  const s = d.setup, [busy, setBusy] = useState(false), [choosing, setChoosing] = useState(false);
  const pick = d.canConnect && (s.googleStatus === 'pick' || (choosing && s.googleStatus === 'active'));
  const list = useApi<{ places: ReviewPlace[]; chosen: string | null }>(pick ? `${REVIEWS_API}/google/places` : null);
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); try { await job(); setChoosing(false); onDone({ kind: 'notice', text: ok }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const connect = async () => { setBusy(true); try { window.location.href = (await reviewsApi<{ url: string }>('/google/connect')).url; } catch (x) { setBusy(false); onDone({ kind: 'error', text: errorText(x) }); } };
  const off = async () => { if (await askConfirm(t('Disconnect Google? The reviews stay at Google; only the copy in UBOS goes.'))) await run(() => reviewsApi('/google/disconnect'), t('Disconnected.')); };
  const on = s.googleStatus !== 'none';
  return (
    <Card title={t('Google Business Profile')} actions={s.googleStatus === 'active' ? <Badge tone="ok">{t('Connected')}</Badge> : s.googleStatus === 'expired' ? <Badge tone="bad">{t('Connect again')}</Badge> : undefined}>
      {!on && <p className="mt-0 text-sm">{t('Connect it to read all your Google reviews here and answer them from UBOS.')}</p>}
      {on && s.locationTitle && <p className="mt-0 text-sm"><b>{s.locationTitle}</b>{s.lastSyncAt && <span className="text-muted-foreground"> · {t('last look: {when}', { when: istWhen(s.lastSyncAt) })}</span>}</p>}
      <Message kind="error">{s.lastError ?? undefined}</Message>
      {pick && (
        <div className="mb-3 flex flex-col gap-2 text-sm">
          <b>{t('Which business is it?')}</b>
          <Message kind="error">{list.error?.message}</Message>
          {list.data?.places.map((p) => <div key={p.location} className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-words">{p.title}{p.address && <span className="text-muted-foreground"> · {p.address}</span>}</span><Button size="sm" disabled={busy} onClick={() => void run(() => reviewsApi('/google/place', 'POST', { location: p.location }), t('Saved.'))}>{t('This one')}</Button></div>)}
          {list.data && !list.data.places.length && <p className="m-0">{t('No business was found in this Google account.')}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {s.googleStatus === 'active' && <Button variant="outline" disabled={busy} onClick={() => void run(() => reviewsApi('/google/sync'), t('Reviews are up to date.'))}>{t('Look for new reviews')}</Button>}
        {d.canConnect && s.googleStatus !== 'active' && s.googleStatus !== 'pick' && <Button variant="outline" disabled={busy || !d.googleReady} onClick={() => void connect()}>{t('Connect Google')}</Button>}
        {d.canConnect && s.googleStatus === 'active' && !choosing && <Button variant="ghost" onClick={() => setChoosing(true)}>{t('Other business')}</Button>}
        {d.canConnect && on && <Button variant="ghost" disabled={busy} onClick={() => void off()}>{t('Disconnect')}</Button>}
      </div>
      {!d.googleReady && <p className="mb-0 text-sm text-muted-foreground">{t('A grey button means UBOS itself is not yet set up for that network.')}</p>}
    </Card>
  );
}
