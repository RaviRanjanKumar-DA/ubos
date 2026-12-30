'use client';

import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Stars } from '@/components/surveys/Stars';
import { Badge, Button, Card, Empty, Message, Tabs } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { REVIEWS_API, reviewsApi, type GoogleReviewRow, type Say } from '@/lib/reviews';
import { ReplyBox } from './ReplyBox';

type Show = 'open' | 'low' | 'all';

/** The reviews at Google and the replies to them. */
export function ReviewList({ aiOn, stamp, onDone }: { aiOn: boolean; stamp: string; onDone: Say }) {
  const [show, setShow] = useState<Show>('open'), [page, setPage] = useState(1), [open, setOpen] = useState<string | null>(null);
  const list = useApi<{ rows: GoogleReviewRow[]; total: number; pages: number }>(`${REVIEWS_API}/list?show=${show}&page=${page}`, { deps: [stamp] }), d = list.data;
  const done = (text: string) => { setOpen(null); void list.refetch(); onDone({ kind: 'notice', text }); };
  const send = async (id: string, text: string) => { await reviewsApi(`/list/${id}/reply`, 'PUT', { text }); done(t('Sent to Google. It shows there after a short check.')); };
  const remove = async (id: string) => { if (!(await askConfirm(t('Delete this reply at Google?')))) return; try { await reviewsApi(`/list/${id}/reply`, 'DELETE'); done(t('Deleted.')); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } };
  return (
    <Card title={t('Reviews')}>
      <Tabs value={show} onChange={(v) => { setShow(v); setPage(1); setOpen(null); }} items={[['open', t('Not answered')], ['low', t('3 stars or fewer')], ['all', t('All')]]} />
      <Message kind="error">{list.error?.message}</Message>
      {d && !d.rows.length && <Empty>{show === 'open' ? t('Every review has a reply.') : t('No reviews here.')}</Empty>}
      <ul className="m-0 list-none divide-y divide-border p-0">{d?.rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-2 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2"><Stars value={r.stars} /><b className="min-w-0 break-words">{r.reviewer ?? t('A Google user')}</b><span className="text-muted-foreground">{istWhen(r.writtenAt)}</span></div>
          {r.comment && <p className="m-0 whitespace-pre-wrap break-words">{r.comment}</p>}
          {r.reply && open !== r.id && (
            <div className="rounded-md bg-secondary p-3">
              <div className="mb-1 flex flex-wrap items-center gap-2"><b>{t('Your reply')}</b>{r.replyState === 'PENDING' && <Badge tone="warn">{t('Google is checking')}</Badge>}{r.replyState === 'REJECTED' && <Badge tone="bad">{t('Refused by Google')}</Badge>}</div>
              <p className="m-0 whitespace-pre-wrap break-words">{r.reply}</p>{r.replyProblem && <p className="mb-0 text-bad">{r.replyProblem}</p>}
            </div>
          )}
          {open === r.id ? <ReplyBox stars={r.stars} text={r.comment ?? ''} start={r.reply ?? ''} aiOn={aiOn} send={(text) => send(r.id, text)} onClose={() => setOpen(null)} />
            : <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>{r.reply ? t('Change') : t('Reply')}</Button>{r.reply && <Button size="sm" variant="ghost" onClick={() => void remove(r.id)}>{t('Delete')}</Button>}</div>}
        </li>
      ))}</ul>
      {!!d && d.pages > 1 && <div className="flex items-center gap-2 pt-2 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</Button>{page} / {d.pages}<Button size="sm" variant="outline" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>›</Button></div>}
    </Card>
  );
}
