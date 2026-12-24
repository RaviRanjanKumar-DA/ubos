'use client';

import { useState } from 'react';
import { NETWORKS } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { dayText } from '@/lib/business';
import { istDay } from '@/lib/ist';
import { social, type SocialData } from '@/lib/social';

/** The connected pages and profiles of this business line. */
export function Accounts({ d, onDone }: { d: SocialData; onDone: (m: { kind: 'notice' | 'error'; text: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<void>) => { setBusy(true); try { await job(); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const connect = (network: string) => void run(async () => { window.location.href = (await social<{ url: string }>(`/connect/${network}`)).url; });
  const off = async (id: string, name: string) => { if (await askConfirm(t('Disconnect {name}? Planned posts for it will not go out.', { name }))) await run(async () => { await social(`/accounts/${id}/disconnect`); onDone({ kind: 'notice', text: t('Disconnected.') }); }); };
  return (
    <Card title={t('Accounts')}>
      {!d.accounts.length && <p className="m-0">{t('No account is connected yet. You can still plan posts: UBOS reminds you at the time, and you post with one copy.')}</p>}
      {d.accounts.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="grey">{NETWORKS[a.network].label}</Badge><b className="min-w-0 break-words">{a.name}</b>
          {a.status === 'expired' ? <Badge tone="bad">{t('Connect again')}</Badge> : a.expiresAt && <span className="text-muted-foreground">{t('signed in until {day}', { day: dayText(istDay(new Date(a.expiresAt))) })}</span>}
          {d.canConnect && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void off(a.id, a.name)}>{t('Disconnect')}</Button>}
        </div>
      ))}
      {d.canConnect && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy || !d.ready.meta} onClick={() => connect('meta')}>{t('Connect Facebook and Instagram')}</Button>
          <Button variant="outline" disabled={busy || !d.ready.linkedin} onClick={() => connect('linkedin')}>{t('Connect LinkedIn')}</Button>
        </div>
      )}
      {(!d.ready.meta || !d.ready.linkedin) && <p className="m-0 text-sm text-muted-foreground">{t('A grey button means UBOS itself is not yet set up for that network.')}</p>}
    </Card>
  );
}
