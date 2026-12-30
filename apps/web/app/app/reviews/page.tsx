'use client';

import { useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { AskSetup } from '@/components/reviews/AskSetup';
import { GoogleProfile } from '@/components/reviews/GoogleProfile';
import { PasteReview } from '@/components/reviews/PasteReview';
import { ReviewList } from '@/components/reviews/ReviewList';
import { Message, PageHeader, Stat, StatRow } from '@/components/ui';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { REVIEWS_API, type ReviewsView } from '@/lib/reviews';

type Msg = { kind: 'notice' | 'error'; text: string };
const RESULT: Record<string, Msg> = {
  GOOGLE_OK: { kind: 'notice', text: 'Google is connected. Your reviews are below.' },
  PICK: { kind: 'notice', text: 'Google is connected. Now choose your business.' },
  NO_PLACES: { kind: 'error', text: 'No business was found in this Google account.' },
  GOOGLE_NO_ACCESS: { kind: 'error', text: 'Google did not let UBOS read the businesses. The reason is shown below.' },
  CANCELLED: { kind: 'error', text: 'Connecting was cancelled.' },
};

/** Google reviews (8.27): asking for them, reading and answering them. */
export default function ReviewsPage() {
  const { version, me } = useShell(), here = !!me?.currentWorkspaceId, [msg, setMsg] = useState<Msg | null>(null);
  const view = useApi<ReviewsView>(here ? REVIEWS_API : null, { deps: [version] }), d = view.data;
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('result');
    if (!result) return;
    window.history.replaceState(null, '', '/app/reviews');
    const m = RESULT[result] ?? { kind: 'error' as const, text: 'Connecting did not work. Please try again.' };
    setMsg({ ...m, text: t(m.text) });
  }, []);
  const done = (m: Msg) => { setMsg(m); void view.refetch(); };
  const head = <PageHeader title={t('Google reviews')} note={t('Ask customers for a review on Google, and answer what they write.')} />;
  if (!here) return <>{head}<PickWorkspace text={t('Reviews belong to one business line.')} /></>;
  const read = d?.setup.googleStatus === 'active' || d?.setup.googleStatus === 'expired';
  return (
    <>
      {head}
      <Message kind="error">{view.error?.message}</Message>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {d && (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
          <StatRow>
            {read && <Stat label={t('Stars on Google')} value={d.setup.averageRating ? `${d.setup.averageRating.toFixed(1)} ★ (${d.setup.totalReviews ?? 0})` : '—'} />}
            {read && <Stat label={t('Not answered')} value={d.unanswered} />}
            <Stat label={t('Asked in 30 days')} value={d.asked} />
            <Stat label={t('Opened the link')} value={d.opened} />
            {!!d.waiting && <Stat label={t('Will be asked soon')} value={d.waiting} />}
          </StatRow>
          {read && <ReviewList aiOn={d.aiOn} stamp={d.setup.lastSyncAt ?? ''} onDone={done} />}
          <AskSetup key={d.setup.reviewUrl ?? ''} d={d} onDone={done} />
          <GoogleProfile d={d} onDone={done} />
          {!read && d.aiOn && <PasteReview />}
        </div>
      )}
    </>
  );
}
