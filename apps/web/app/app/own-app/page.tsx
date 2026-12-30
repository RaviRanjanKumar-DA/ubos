'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { AppMessages, type AppMessage } from '@/components/own-app/AppMessages';
import { IconMaker } from '@/components/own-app/IconMaker';
import { UpiQr } from '@/components/pos/UpiQr';
import { Badge, Button, Card, Field, Input, Message, PageHeader, Stat, StatRow } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';

interface OwnApp { portalOn: boolean; enabled: boolean; name: string; hasIcon: boolean; hasLogo: boolean; color: string; url: string; apps: number; phones: number; workspaces: { id: string; name: string }[]; messages: AppMessage[] }

/** The customer portal as an app under the business's own name and logo (8.35). */
export default function OwnAppPage() {
  const { me } = useShell();
  const { data: d, error, refetch } = useApi<OwnApp>('/api/v1/own-app');
  const [typed, setTyped] = useState<string | null>(null), [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null), [busy, setBusy] = useState(false);
  const reload = () => { void refetch(); };
  const name = typed ?? d?.name ?? '';
  const save = async (enabled: boolean) => {
    setBusy(true); setMsg(null);
    try { await api('/api/v1/own-app', { method: 'PUT', body: { enabled, name } }); setMsg({ kind: 'notice', text: enabled ? t('Saved. Your app is on.') : t('Saved. The app is off. The portal itself still works.') }); setTyped(null); reload(); }
    catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  return (
    <>
      <PageHeader title={t('Your own app')} note={t('Customers put your portal on their phone under your name and logo, and get notifications. It needs no app store.')} actions={d && (d.enabled ? <Badge tone="ok">{t('The app is on')}</Badge> : <Badge>{t('The app is off')}</Badge>)} />
      <Message kind="error">{error?.message}</Message>
      {d && !d.portalOn && <Message kind="notice">{t('The app is your customer portal. Switch the portal on first.')} <Link href="/app/portal">{t('Open the portal settings')}</Link></Message>}
      {d && (
        <div className="flex flex-col gap-4">
          {d.enabled && <StatRow><Stat label={t('Customers using the app')} value={d.apps} /><Stat label={t('Phones with notifications')} value={d.phones} /></StatRow>}
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card title={t('Name and icon')}>
              <div className="flex flex-col gap-4">
                <Field label={t('Name under the icon')} hint={t('Short names are not cut off: 12 letters or fewer are best.')}><Input value={name} onChange={(e) => setTyped(e.target.value)} minLength={2} maxLength={30} /></Field>
                {d.portalOn && <IconMaker org={me.tenant.slug} name={name} color={d.color} hasLogo={d.hasLogo} hasIcon={d.hasIcon} onSaved={reload} />}
                <Message kind={msg?.kind ?? 'notice'}>{msg?.text}</Message>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy || !d.portalOn || !d.hasIcon || name.trim().length < 2} onClick={() => save(true)}>{d.enabled ? t('Save') : t('Switch the app on')}</Button>
                  {d.enabled && <Button variant="ghost" disabled={busy} onClick={() => save(false)}>{t('Switch it off')}</Button>}
                </div>
                {!d.hasIcon && d.portalOn && <p className="m-0 text-sm text-muted">{t('Choose the icon first, then switch the app on.')}</p>}
              </div>
            </Card>
            <Card title={t('Give it to your customers')}>
              {!d.enabled ? <p className="m-0 text-muted">{t('Once the app is on, its link and QR code are here.')}</p> : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <UpiQr text={d.url} size={148} label={t('QR code of your app')} />
                    <ol className="m-0 flex min-w-0 flex-1 basis-52 flex-col gap-1.5 pl-5"><li>{t('The customer scans the code or opens the link.')}</li><li>{t('They sign in with the code UBOS sends them.')}</li><li>{t('They press “Install the app”. On an iPhone: Share, then “Add to Home Screen”.')}</li><li>{t('They switch on notifications.')}</li></ol>
                  </div>
                  <div className="flex gap-2"><Input readOnly value={d.url} aria-label={t('Link of your app')} onFocus={(e) => e.target.select()} /><Button variant="outline" onClick={() => { navigator.clipboard?.writeText(d.url).then(() => setMsg({ kind: 'notice', text: t('The link is copied.') })).catch(() => undefined); }}>{t('Copy')}</Button></div>
                  <p className="m-0 text-sm text-muted">{t('A notification goes out for your messages, a new bill, an answer to a ticket and a shared document.')}</p>
                </div>
              )}
            </Card>
          </div>
          <AppMessages on={d.enabled} rows={d.messages} workspaces={d.workspaces} reload={reload} />
        </div>
      )}
    </>
  );
}
