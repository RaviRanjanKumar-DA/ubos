'use client';

import { useState } from 'react';
import Link from 'next/link';
import { WA_QUALITY } from '@ubos/shared';
import { StackCard } from '@/components/StackCard';
import { Button, Empty, Field, Input, Message, Stat, StatRow } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { WA_API, waApi, type NumberProfile, type NumberView, type Say } from '@/lib/whatsapp-crm';

/** The WhatsApp number: its quality, how many people it may write to, and its public profile. */
export function NumberCard({ say }: { say: Say }) {
  const view = useApi<NumberView>(`${WA_API}/number`), [busy, setBusy] = useState(false), d = view.data, h = d?.health;
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); try { await job(); say({ kind: 'notice', text: ok }); await view.refetch(); } catch (e) { say({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  return (
    <>
      <StackCard title={t('Your WhatsApp number')} actions={<Button size="sm" variant="outline" disabled={busy || !d?.connected} onClick={() => void run(() => waApi('/number', 'POST'), t('Read from Meta.'))}>{t('Ask Meta now')}</Button>}>
        <Message kind="error">{view.error?.message}</Message>
        {d && !d.connected && <Message kind="error">{t('WhatsApp is not connected yet.')} <Link href="/app/integrations">{t('Open Integrations')}</Link></Message>}
        {d?.connected && !h && <Empty>{t('Press “Ask Meta now” to see the state of your number.')}</Empty>}
        {h && (
          <>
            <StatRow>
              <Stat label={t('Number')} value={<span className="text-base break-words">{h.phone ?? '—'}</span>} note={h.name ?? undefined} />
              <Stat label={t('Quality')} value={t(WA_QUALITY[(h.quality ?? 'UNKNOWN') as keyof typeof WA_QUALITY] ?? h.quality!)} />
              <Stat label={t('New people in 24 hours')} value={d.unlimited ? t('No limit') : d.limit ? d.limit.toLocaleString('en-IN') : '—'} />
              <Stat label={t('State')} value={<span className="text-base">{h.status === 'CONNECTED' ? t('Connected') : h.status ?? '—'}</span>} />
            </StatRow>
            {h.quality === 'RED' && <Message kind="error">{t('Many people blocked or reported your messages. Write only to those who expect it, else Meta lowers your limit.')}</Message>}
            {d.checkedAt && <p className="m-0 text-sm text-muted-foreground">{t('Read from Meta on {when}.', { when: istWhen(d.checkedAt) })}</p>}
          </>
        )}
      </StackCard>
      {h && <Profile key={d.checkedAt ?? ''} p={h.profile ?? {}} off={!d.canManage || busy} onSave={(p) => void run(() => waApi('/profile', 'PATCH', p), t('Your WhatsApp profile is changed.'))} />}
    </>
  );
}

function Profile({ p, off, onSave }: { p: NumberProfile; off: boolean; onSave: (p: NumberProfile) => void }) {
  const [f, setF] = useState({ about: p.about ?? '', description: p.description ?? '', address: p.address ?? '', email: p.email ?? '', web: p.websites?.[0] ?? '', web2: p.websites?.[1] ?? '' });
  const save = () => { const { web, web2, about, ...rest } = f; onSave({ ...rest, ...(about.trim() ? { about } : {}), websites: [web, web2].map((x) => x.trim()).filter(Boolean) }); };
  return (
    <StackCard title={t('Profile that customers see')} className="mt-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Short line under the name')}><Input value={f.about} maxLength={139} disabled={off} onChange={(e) => setF({ ...f, about: e.target.value })} /></Field>
        <Field label={t('Email')}><Input type="email" value={f.email} maxLength={128} disabled={off} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={t('What you do')} className="sm:col-span-2"><textarea className="input" rows={3} maxLength={512} value={f.description} disabled={off} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label={t('Address')} className="sm:col-span-2"><Input value={f.address} maxLength={256} disabled={off} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label={t('Website')}><Input value={f.web} maxLength={256} placeholder="https://" disabled={off} onChange={(e) => setF({ ...f, web: e.target.value })} /></Field>
        <Field label={t('Second website')}><Input value={f.web2} maxLength={256} placeholder="https://" disabled={off} onChange={(e) => setF({ ...f, web2: e.target.value })} /></Field>
      </div>
      <div><Button disabled={off} onClick={save}>{t('Save at WhatsApp')}</Button></div>
    </StackCard>
  );
}
