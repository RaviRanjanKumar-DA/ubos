'use client';

import Link from 'next/link';
import { BULK_FIELDS, BULK_FIELDS_FOR, WA_CATEGORIES } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { FillPicker } from '@/components/whatsapp/FillPicker';
import { WaPreview } from '@/components/whatsapp/WaPreview';
import { Badge, Empty, Field, Input, Message, Select } from '@/components/ui';
import type { BulkInput, BulkOptions } from '@/lib/bulk-messages';
import { t } from '@/lib/i18n';

/** Step 2: the words. An approved template for WhatsApp and SMS, a template or free text for email. */
export function TextStep({ f, set, o, columns }: { f: BulkInput; set: (x: Partial<BulkInput>) => void; o: BulkOptions; columns: string[] }) {
  const { can } = useShell(), kind = f.audience.kind, list = o.templates.filter((x) => x.channel === f.channel), tpl = list.find((x) => x.id === f.templateId);
  const choices: [string, string][] = [...BULK_FIELDS_FOR[kind].map((k) => [k, BULK_FIELDS[k]] as [string, string]), ...(kind === 'leads' || kind === 'customers' ? o.fields.map((x) => [x.key, x.label] as [string, string]) : []), ...(kind === 'numbers' ? columns.map((c) => [`col:${c}`, t('Column: {name}', { name: c })] as [string, string]) : [])];
  const name = (fill: string) => (fill.startsWith('text:') ? fill.slice(5) : fill ? `[${t(choices.find(([k]) => k === fill)?.[1] ?? fill)}]` : '…');
  // The template's own choices are the start; they may not fit these people, then they are chosen again here.
  const choose = (id: string) => { const x = list.find((y) => y.id === id); set({ templateId: id || null, fill: x ? x.variables.map((v) => (v.startsWith('text:') || choices.some(([k]) => k === v) ? v : '')) : [] }); };
  const fills = f.fill.length === (tpl?.variables.length ?? 0) ? f.fill : tpl?.variables ?? [];
  const insert = (k: string) => set({ body: `${f.body ?? ''}{{${k}}}` });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 flex-col gap-4">
        {!(f.channel === 'email' && !list.length) && <Field label={f.channel === 'email' ? t('Template (or write it below)') : t('Approved template')} hint={f.channel === 'whatsapp' ? t('WhatsApp allows only templates that Meta approved for messages to many people.') : f.channel === 'sms' ? t('India’s DLT rule allows only registered SMS templates.') : undefined}><Select value={f.templateId ?? ''} onChange={(e) => choose(e.target.value)} options={[['', f.channel === 'email' ? t('I write it myself') : t('Choose…')], ...list.map((x) => [x.id, `${x.name}${x.channel === 'whatsapp' ? ` · ${x.language}` : ''}`] as [string, string])]} /></Field>}
        {f.channel === 'whatsapp' && can('feature:svc.whatsapp_crm') && can('crm.whatsapp.broadcast') && <Link className="text-sm" href="/app/whatsapp?tab=templates">{t('Write a new WhatsApp template')}</Link>}
        {!list.length && f.channel !== 'email' && <Empty>{t('There is no template for this channel yet.')}</Empty>}
        {tpl?.blocked && <Message kind="error">{t(tpl.blocked)}</Message>}
        {tpl && f.channel === 'whatsapp' && <div><Badge tone="grey">{t(WA_CATEGORIES[tpl.category as keyof typeof WA_CATEGORIES] ?? tpl.category)}</Badge></div>}
        {tpl?.category === 'utility' && f.purpose === 'marketing' && <Message kind="error">{t('This template is for service updates. For offers use a marketing template, else Meta can stop it.')}</Message>}
        {fills.map((v, i) => <div key={i}><span className="mb-1 block text-sm font-medium">{t('Blank {n}', { n: i + 1 })}</span><FillPicker label={t('Blank {n}', { n: i + 1 })} value={v} choices={choices} onChange={(x) => set({ fill: fills.map((y, k) => (k === i ? x : y)) })} /></div>)}
        {f.channel === 'email' && !f.templateId && (
          <>
            <Field label={t('Subject')}><Input value={f.subject ?? ''} maxLength={200} onChange={(e) => set({ subject: e.target.value })} /></Field>
            <Field label={t('Message')}><textarea className="input" rows={9} maxLength={5000} value={f.body ?? ''} onChange={(e) => set({ body: e.target.value })} /></Field>
            <div className="flex flex-wrap items-center gap-1.5 text-sm"><span>{t('Add:')}</span>{choices.map(([k, l]) => <button type="button" key={k} className="chip sm" onClick={() => insert(k)}>{t(l)}</button>)}</div>
            <p className="m-0 text-sm text-muted-foreground">{t('A link to stop these emails is added at the end.')}</p>
          </>
        )}
      </div>
      {(tpl || f.body) && (f.channel === 'whatsapp' && tpl ? <WaPreview body={tpl.body} variables={fills} extras={tpl.extras} value={name} />
        : <div className="max-w-sm rounded-lg bg-secondary p-3 text-sm">{(tpl?.subject ?? f.subject) && <b className="mb-1 block break-words">{tpl?.subject ?? f.subject}</b>}<div className="whitespace-pre-wrap break-words">{tpl ? tpl.body.replace(/\{\{(\d+)\}\}/g, (_, n) => name(fills[Number(n) - 1] ?? '')) : f.body}</div></div>)}
    </div>
  );
}
