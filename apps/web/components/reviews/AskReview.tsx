'use client';

import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { Button, Card, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { REVIEWS_API, reviewsApi } from '@/lib/reviews';

interface Data { ready: boolean; last: { status: string; channel: string; sentAt: string | null; openedAt: string | null } | null }

/** Asks this customer for a Google review: by email, or with a link to send on WhatsApp. */
export function AskReview({ customerId }: { customerId: string }) {
  const { can } = useShell();
  const { data, refetch } = useApi<Data>(can('feature:svc.reviews') ? `${REVIEWS_API}/customers/${customerId}` : null);
  const [link, setLink] = useState<{ url: string; text: string } | null>(null), [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null), [busy, setBusy] = useState(false);
  if (!data?.ready) return null;
  const ask = async (how: 'email' | 'link') => {
    setBusy(true); setMsg(null); setLink(null);
    try { const r = await reviewsApi<{ url?: string; text?: string }>(`/customers/${customerId}`, 'POST', { how }); if (r.url) setLink({ url: r.url, text: r.text! }); else setMsg({ kind: 'notice', text: t('Email sent') }); void refetch(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  const l = data.last;
  return (
    <Card title={t('Google review')} className="mt-3.5">
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      <p className="mt-0 text-sm text-muted-foreground">{!l ? t('Not asked yet.') : l.status === 'queued' ? t('UBOS will ask by email soon.') : l.openedAt ? t('Asked. The link was opened on {when}.', { when: istWhen(l.openedAt) }) : t('Asked on {when}, link not opened yet.', { when: istWhen(l.sentAt!) })}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void ask('email')}>{t('Ask by email')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void ask('link')}>{t('Get a link')}</Button>
      </div>
      {link && (
        <div className="mt-3 flex flex-col gap-2 rounded-md bg-secondary p-3 text-sm">
          <p className="m-0 whitespace-pre-wrap break-words">{link.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(link.text).then(() => setMsg({ kind: 'notice', text: t('Text copied.') }), () => undefined)}>{t('Copy the text')}</Button>
            <a className="btn sm outline" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(link.text)}`}>{t('Send on WhatsApp')}</a>
          </div>
        </div>
      )}
    </Card>
  );
}
