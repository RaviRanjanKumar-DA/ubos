'use client';

import { useState } from 'react';
import { BULK_AUDIENCES, BULK_CHANNELS, BULK_PURPOSES, type BulkAudienceKind, type BulkChannel, type BulkPurpose } from '@ubos/shared';
import { Field, Input, Message, Select } from '@/components/ui';
import { newAudience, type BulkInput, type BulkOptions } from '@/lib/bulk-messages';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';

type Set = (x: Partial<BulkInput>) => void;
const Pick = ({ on, title, hint, onClick, disabled }: { on: boolean; title: string; hint?: string; onClick: () => void; disabled?: boolean }) => (
  <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 text-left text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'border-brand bg-brand-50' : 'border-border bg-card'}`}><b>{title}</b>{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</button>
);

/** Step 1: what kind of message, on which channel, and to whom. */
export function WhoStep({ f, set, o, listed, paste, setPaste }: { f: BulkInput; set: Set; o: BulkOptions; listed: number; paste: string; setPaste: (v: string) => void }) {
  const [problem, setProblem] = useState(''), a = f.audience, on = (x: Partial<typeof a>) => set({ audience: { ...a, ...x } });
  const readFile = async (file: File | undefined) => { setProblem(''); if (!file) return; if (file.size > 2 * 1024 * 1024) return setProblem(t('The file can have at most 2 MB')); setPaste(await file.text()); };
  const kinds = (Object.keys(BULK_AUDIENCES) as BulkAudienceKind[]).filter((k) => (k !== 'batch' || o.batches.length) && (k !== 'event' || o.events.length));
  return (
    <div className="flex flex-col gap-5">
      <Field label={t('Name (only your team sees it)')}><Input value={f.name} maxLength={80} placeholder={t('e.g. January fee reminder')} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div><b className="text-sm">{t('What kind of message is it?')}</b><div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-5">{(Object.keys(BULK_PURPOSES) as BulkPurpose[]).map((k) => <Pick key={k} on={f.purpose === k} title={t(BULK_PURPOSES[k].label)} hint={t(BULK_PURPOSES[k].hint)} onClick={() => set({ purpose: k })} />)}</div></div>
      <div><b className="text-sm">{t('Where?')}</b><div className="mt-2 grid grid-cols-3 gap-2">{(Object.keys(BULK_CHANNELS) as BulkChannel[]).filter((k) => o.channels[k]).map((k) => <Pick key={k} on={f.channel === k} title={BULK_CHANNELS[k]} hint={o.channels[k]!.connected ? undefined : t('Not connected yet')} onClick={() => set({ channel: k, templateId: null, fill: [] })} />)}</div>
        {!o.channels[f.channel]?.connected && f.channel !== 'email' && <p className="mb-0 text-sm text-muted-foreground">{t('You can prepare the message now. Before sending, connect it in Integrations.')}</p>}</div>
      <div><b className="text-sm">{t('To whom?')}</b><div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-5">{kinds.map((k) => <Pick key={k} on={a.kind === k} title={t(BULK_AUDIENCES[k])} onClick={() => set({ audience: newAudience(k), fill: [] })} />)}</div></div>
      {a.kind === 'leads' && (a.leadIds?.length ? <Message>{t('{n} leads that you ticked on the Leads page.', { n: a.leadIds.length })}</Message> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Which leads')} hint={t('Make a list on the Leads page to choose by stage, source, city and more.')}><Select value={a.listId ?? ''} onChange={(e) => on({ listId: e.target.value || undefined })} options={[['', t('All leads')], ...o.lists.map((l) => [l.id, l.name] as [string, string])]} /></Field>
          <label className="flex items-start gap-2 text-sm sm:mt-7"><input type="checkbox" className="mt-1" checked={a.openOnly !== false} onChange={(e) => on({ openOnly: e.target.checked })} />{t('Leave out leads that are won or lost')}</label>
        </div>
      ))}
      {a.kind === 'customers' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('What they bought')}><Select value={a.packageId ?? ''} onChange={(e) => on({ packageId: e.target.value || undefined })} options={[['', t('Anything')], ...o.packages.map((p) => [p.id, p.name] as [string, string])]} /></Field>
          <Field label={t('When')}><Select value={a.boughtDays ? a.when ?? 'within' : ''} onChange={(e) => on(e.target.value ? { when: e.target.value as 'within', boughtDays: a.boughtDays ?? 90 } : { boughtDays: undefined, when: undefined })} options={[['', t('At any time')], ['within', t('In the last days')], ['before', t('Not in the last days')]]} /></Field>
          {!!a.boughtDays && <Field label={t('Days')}><Input type="number" min={1} max={3650} value={a.boughtDays} onChange={(e) => on({ boughtDays: Math.min(3650, Math.max(1, Number(e.target.value) || 1)) })} /></Field>}
        </div>
      )}
      {a.kind === 'batch' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <fieldset className="m-0 flex max-h-56 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-3 text-sm"><legend className="px-1 font-medium">{t('Batches')}</legend>
            {o.batches.map((b) => <label key={b.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={!!a.batchIds?.includes(b.id)} onChange={(e) => on({ batchIds: e.target.checked ? [...(a.batchIds ?? []), b.id].slice(0, 20) : a.batchIds?.filter((x) => x !== b.id) })} />{b.name} <span className="text-muted-foreground">({b.students})</span></label>)}</fieldset>
          <Field label={t('Who')}><Select value={a.who} onChange={(e) => on({ who: e.target.value })} options={[['students', t('Students')], ['parents', t('Parents')], ['both', t('Students and parents')]]} /></Field>
        </div>
      )}
      {a.kind === 'event' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Event')}><Select value={a.eventId ?? ''} onChange={(e) => on({ eventId: e.target.value || undefined })} options={[['', t('Choose…')], ...o.events.map((x) => [x.id, `${x.title} · ${istWhen(x.startsAt)}`] as [string, string])]} /></Field>
          <Field label={t('Who')}><Select value={a.who} onChange={(e) => on({ who: e.target.value })} options={[['confirmed', t('Everybody with a place')], ['unpaid', t('Registered, not paid yet')], ['came', t('Those who came')], ['missed', t('Those who did not come')]]} /></Field>
        </div>
      )}
      {a.kind === 'numbers' && (
        <div className="flex flex-col gap-3">
          {listed > 0 && !paste && <Message>{t('{n} people are on the list. A new list replaces it.', { n: listed })}</Message>}
          <Field label={f.channel === 'email' ? t('Email addresses') : t('Mobile numbers')} hint={t('One in each line, with commas, or a CSV with headings: name, mobile, due_date … The other columns can fill blanks.')}><textarea className="input" rows={6} value={paste} placeholder={f.channel === 'email' ? 'name,email\nAsha,asha@example.com' : 'name,mobile,due_date\nAsha,9812345678,5 Jan'} onChange={(e) => setPaste(e.target.value)} /></Field>
          <input type="file" accept=".csv,.txt,text/csv,text/plain" aria-label={t('Upload a CSV file')} className="text-sm" onChange={(e) => void readFile(e.target.files?.[0])} />
          <Message kind="error">{problem}</Message>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!a.agreed} onChange={(e) => on({ agreed: e.target.checked })} />{t('These people agreed to get messages from us. Messages to bought or copied numbers get the WhatsApp number blocked.')}</label>
        </div>
      )}
    </div>
  );
}
