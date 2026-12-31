'use client';

import { useState } from 'react';
import { StackCard } from '@/components/StackCard';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { clock, minutes, WA_API, waApi, type RepliesView, type Say } from '@/lib/whatsapp-crm';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** What WhatsApp does by itself: welcome, closed, giving chats to people, reminding and closing. */
export function AutoReplies({ say }: { say: Say }) {
  const view = useApi<RepliesView>(`${WA_API}/settings`);
  return <><Message kind="error">{view.error?.message}</Message>{view.data && <Form d={view.data} say={say} onSaved={() => void view.refetch()} />}</>;
}

function Form({ d, say, onSaved }: { d: RepliesView; say: Say; onSaved: () => void }) {
  const [f, setF] = useState(d), [busy, setBusy] = useState(false), off = !d.canManage, set = (x: Partial<RepliesView>) => setF({ ...f, ...x });
  const save = async () => {
    setBusy(true);
    const { people: _p, canManage: _c, ...body } = f;
    try { await waApi('/settings', 'PATCH', body); say({ kind: 'notice', text: t('Saved.') }); onSaved(); } catch (e) { say({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  const box = (k: 'welcomeOn' | 'awayOn' | 'shareChats', label: string) => <label className="flex items-start gap-2 text-sm font-medium"><input type="checkbox" className="mt-1" checked={f[k]} disabled={off} onChange={(e) => set({ [k]: e.target.checked })} />{label}</label>;
  const hours = (day: number, w: [number, number][]) => set({ hours: { ...f.hours, [day]: w } });
  return (
    <StackCard title={t('Automatic replies')}>
      {off && <Message>{t('These rules are for the whole organization. Somebody with the right for the whole organization can change them.')}</Message>}
      <div className="flex flex-col gap-3">
        {box('welcomeOn', t('Welcome a customer who writes for the first time'))}
        {f.welcomeOn && <Field label={t('Welcome message')} hint={t('{{first_name}}, {{name}} and {{business}} are filled in. If a chatbot is on, the bot answers instead.')}><textarea className="input" rows={3} maxLength={1000} disabled={off} value={f.welcomeText} onChange={(e) => set({ welcomeText: e.target.value })} /></Field>}
      </div>
      <div className="flex flex-col gap-3 border-0 border-t border-solid border-border pt-4">
        {box('awayOn', t('Say when we are closed'))}
        {f.awayOn && (
          <>
            <Field label={t('Message when closed')} hint={t('Goes at most once every few hours to the same customer.')}><textarea className="input" rows={3} maxLength={1000} disabled={off} value={f.awayText} onChange={(e) => set({ awayText: e.target.value })} /></Field>
            <div className="flex flex-col gap-2 text-sm"><b>{t('Opening hours')}</b>
              {[1, 2, 3, 4, 5, 6, 0].map((day) => { const w = f.hours[day]?.[0], rest = f.hours[day]?.slice(1) ?? []; return (
                <div key={day} className="flex min-h-9 flex-wrap items-center gap-2"><label className="flex w-32 items-center gap-2"><input type="checkbox" disabled={off} checked={!!w} onChange={(e) => hours(day, e.target.checked ? [[600, 1140]] : [])} />{t(DAYS[day])}</label>
                  {w ? <><Input type="time" className="w-32" aria-label={t('Opens at')} disabled={off} value={clock(w[0])} onChange={(e) => e.target.value && hours(day, [[minutes(e.target.value), w[1]], ...rest])} /><span>–</span><Input type="time" className="w-32" aria-label={t('Closes at')} disabled={off} value={w[1] === 1440 ? '23:59' : clock(w[1])} onChange={(e) => e.target.value && hours(day, [[w[0], e.target.value === '23:59' ? 1440 : minutes(e.target.value)], ...rest])} /></> : <span className="text-muted-foreground">{t('Closed')}</span>}</div>
              ); })}</div>
          </>
        )}
      </div>
      <div className="flex flex-col gap-3 border-0 border-t border-solid border-border pt-4">
        {box('shareChats', t('Give new chats without an owner to the team, one after the other'))}
        {f.shareChats && <div className="flex max-h-48 flex-wrap gap-x-5 gap-y-1.5 overflow-y-auto text-sm">{f.people.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" disabled={off} checked={f.shareWith.includes(p.id)} onChange={(e) => set({ shareWith: e.target.checked ? [...f.shareWith, p.id] : f.shareWith.filter((x) => x !== p.id) })} />{p.name}</label>)}</div>}
      </div>
      <div className="grid gap-3 border-0 border-t border-solid border-border pt-4 sm:grid-cols-2">
        <Field label={t('Remind the person when a customer waits')}><Select disabled={off} value={String(f.remindMinutes)} onChange={(e) => set({ remindMinutes: Number(e.target.value) })} options={[...new Set([0, 5, 10, 15, 30, 60, 120, f.remindMinutes])].sort((a, b) => a - b).map((n) => [String(n), n ? t('After {n} minutes', { n }) : t('No reminder')])} /></Field>
        <Field label={t('Close quiet chats')} hint={t('The chat opens again when the customer writes.')}><Select disabled={off} value={String(f.closeAfterDays)} onChange={(e) => set({ closeAfterDays: Number(e.target.value) })} options={[...new Set([0, 1, 2, 3, 7, 14, 30, f.closeAfterDays])].sort((a, b) => a - b).map((n) => [String(n), n ? t('After {n} days', { n }) : t('Never')])} /></Field>
      </div>
      {!off && <div><Button disabled={busy} onClick={() => void save()}>{t('Save')}</Button></div>}
    </StackCard>
  );
}
