'use client';

import { useState } from 'react';
import { isMediaHeader, waBlanks, WA_HEADER_FILES, WA_LIMITS, waTemplateProblems, type WaButton, type WaButtonType, type WaExtras, type WaHeaderFormat } from '@ubos/shared';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { FillPicker } from '@/components/whatsapp/FillPicker';
import { StackCard } from '@/components/StackCard';
import { WaPreview } from '@/components/whatsapp/WaPreview';
import { apiUpload } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { FILL_CHOICES, fitBlanks, sample, WA_API, waApi, type WaTemplateRow } from '@/lib/whatsapp-crm';

const LANGS: [string, string][] = [['en', 'English'], ['hi', 'हिन्दी'], ['en_IN', 'English (India)'], ['bn', 'বাংলা'], ['gu', 'ગુજરાતી'], ['kn', 'ಕನ್ನಡ'], ['ml', 'മലയാളം'], ['mr', 'मराठी'], ['pa', 'ਪੰਜਾਬੀ'], ['ta', 'தமிழ்'], ['te', 'తెలుగు'], ['ur', 'اردو']];
const KINDS: [WaButtonType, string][] = [['QUICK_REPLY', 'Reply button'], ['URL', 'Open a website'], ['PHONE_NUMBER', 'Call us'], ['COPY_CODE', 'Copy a coupon code']];

/** Writes or changes a template, shows how it looks, and says what Meta would refuse before it is sent there. */
export function TemplateForm({ row, onDone, onClose }: { row: WaTemplateRow | null; onDone: (text: string) => void; onClose: () => void }) {
  const [f, setF] = useState({ name: row?.name ?? '', language: row?.language ?? 'en', category: row?.category ?? 'marketing', body: row?.body ?? '', variables: row?.variables ?? [] }), [x, setX] = useState<WaExtras>(row?.extras ?? {});
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [id, setId] = useState(row?.id ?? null);
  const variables = fitBlanks(f.variables, f.body), examples = fitBlanks(x.examples ?? [], f.body), buttons = x.buttons ?? [], h = x.header, media = isMediaHeader(h);
  const extras: WaExtras = { ...x, examples, footer: x.footer?.trim() || undefined, buttons: buttons.length ? buttons : undefined };
  const problems = [...(f.name ? [] : ['Give the template a name']), ...waTemplateProblems({ ...f, name: f.name || 'x', variables, extras }), ...(variables.some((v) => !v || v === 'text:') ? ['Say what fills each blank'] : []), ...(media && !file && !row?.file ? ['Add the photo, video or document of this template first'] : [])];
  const setButton = (i: number, b: Partial<WaButton>) => setX({ ...x, buttons: buttons.map((y, k) => (k === i ? { ...y, ...b } : y)) });
  const save = async (submit: boolean) => {
    setBusy(true); setErr('');
    try {
      const body = { category: f.category, body: f.body.trim(), variables, extras }, same = row?.atMeta && row.extras.header?.format === h?.format, bytes = () => new Blob([file!], { type: 'application/octet-stream' });
      // At Meta already: a new file goes up first, so that the change carries it.
      if (same && file) await apiUpload(`${WA_API}/templates/${row!.id}/file?name=${encodeURIComponent(file.name)}`, bytes());
      const saved = id ? await waApi<WaTemplateRow>(`/templates/${id}`, 'PATCH', body) : await waApi<WaTemplateRow>('/templates', 'POST', { ...body, name: f.name, language: f.language });
      setId(saved.id);
      if (!row?.atMeta) {
        if (file && media) await apiUpload(`${WA_API}/templates/${saved.id}/file?name=${encodeURIComponent(file.name)}`, bytes());
        if (submit) await waApi(`/templates/${saved.id}/submit`);
      }
      onDone(submit || row?.atMeta ? t('Sent to Meta. The answer often comes within minutes, sometimes within a day.') : t('Saved as a draft.'));
    } catch (e) { setErr(errorText(e)); setBusy(false); }
  };
  return (
    <StackCard title={row ? t('Change the template') : t('New template')} actions={<Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Name')} hint={id ? undefined : t('Small letters, digits and _')}><Input value={f.name} maxLength={100} disabled={!!id} placeholder="fee_reminder" onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, '_') })} /></Field>
            <Field label={t('Language')}><Select value={f.language} disabled={!!id} onChange={(e) => setF({ ...f, language: e.target.value })} options={LANGS.some(([k]) => k === f.language) ? LANGS : [...LANGS, [f.language, f.language]]} /></Field>
            <Field label={t('Kind')} hint={f.category === 'marketing' ? t('Offers and news. Costs more.') : t('Only about something the customer ordered or booked.')}><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={[['marketing', t('Marketing')], ['utility', t('Service update (utility)')]]} /></Field>
          </div>
          <Field label={t('Heading (optional)')}><Select value={h?.format ?? ''} onChange={(e) => { setFile(null); setX({ ...x, header: e.target.value ? { format: e.target.value as WaHeaderFormat } : undefined }); }} options={([['', t('No heading')], ['TEXT', t('Words')], ['IMAGE', t('Photo')], ['VIDEO', t('Video')], ['DOCUMENT', t('PDF')]] as [string, string][]).filter(([k]) => !row?.atMeta || !(k in WA_HEADER_FILES) || k === row.extras.header?.format)} /></Field>
          {h?.format === 'TEXT' && <><Input aria-label={t('Words of the heading')} value={h.text ?? ''} maxLength={WA_LIMITS.header + 10} placeholder={t('e.g. Fee reminder')} onChange={(e) => setX({ ...x, header: { ...h, text: e.target.value } })} />{waBlanks(h.text ?? '') > 0 && <FillPicker label={t('Blank in the heading')} value={h.fill ?? ''} choices={FILL_CHOICES} onChange={(v) => setX({ ...x, header: { ...h, fill: v || undefined } })} />}</>}
          {media && <Field label={h.format === 'IMAGE' ? t('Photo (JPG or PNG, up to 5 MB)') : h.format === 'VIDEO' ? t('Video (MP4, up to 16 MB)') : t('PDF (up to 16 MB)')} hint={row?.file && !file ? t('Now: {name}', { name: row.file.name ?? '' }) : t('Everybody who gets the message gets this file.')}><input type="file" className="text-sm" accept={WA_HEADER_FILES[h.format].types.join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
          <Field label={t('Message')} hint={t('Write {{1}}, {{2}} where the name, date or amount goes. *bold* and _italic_ work.')}><textarea className="input" rows={6} maxLength={WA_LIMITS.body} value={f.body} placeholder={t('Hello {{1}}, your fee of {{2}} is due this week.')} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          {variables.map((v, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div><span className="mb-1 block text-sm font-medium">{t('Blank {n}', { n: i + 1 })}</span><FillPicker label={t('Blank {n}', { n: i + 1 })} value={v} choices={FILL_CHOICES} onChange={(y) => setF({ ...f, variables: variables.map((z, k) => (k === i ? y : z)) })} /></div>
              <Field label={t('Example for Meta')}><Input maxLength={200} value={examples[i]} placeholder="Asha" onChange={(e) => setX({ ...x, examples: examples.map((z, k) => (k === i ? e.target.value : z)) })} /></Field>
            </div>
          ))}
          <Field label={t('Small text at the end (optional)')}><Input value={x.footer ?? ''} maxLength={WA_LIMITS.footer} placeholder={f.category === 'marketing' ? t('Reply STOP to stop these messages') : ''} onChange={(e) => setX({ ...x, footer: e.target.value })} /></Field>
          <div className="flex flex-col gap-3">
            <b className="text-sm">{t('Buttons (optional)')}</b>
            {buttons.map((b, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)] items-end gap-2 rounded-md border border-border p-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
                <Field label={t('What it does')}><Select value={b.type} onChange={(e) => setButton(i, { type: e.target.value as WaButtonType, url: undefined, phone: undefined, example: undefined, fill: undefined })} options={KINDS.map(([k, l]) => [k, t(l)])} /></Field>
                <Field label={t('Words')}><Input value={b.text} maxLength={WA_LIMITS.button} onChange={(e) => setButton(i, { text: e.target.value })} /></Field>
                <Button size="sm" variant="ghost" onClick={() => setX({ ...x, buttons: buttons.filter((_, k) => k !== i) })}>{t('Remove')}</Button>
                {b.type === 'URL' && <Field className="sm:col-span-3" label={t('Web address')} hint={t('{{1}} at the end can be filled for each person.')}><Input value={b.url ?? ''} maxLength={WA_LIMITS.url} placeholder="https://" onChange={(e) => setButton(i, { url: e.target.value.trim() })} /></Field>}
                {b.type === 'URL' && /\{\{1\}\}$/.test(b.url ?? '') && <div className="sm:col-span-3"><FillPicker label={t('End of the address')} value={b.fill ?? ''} choices={FILL_CHOICES} onChange={(v) => setButton(i, { fill: v || undefined })} /></div>}
                {b.type === 'PHONE_NUMBER' && <Field className="sm:col-span-3" label={t('Phone number')}><Input value={b.phone ?? ''} maxLength={20} placeholder="+919812345678" onChange={(e) => setButton(i, { phone: e.target.value.replace(/[^\d+]/g, '') })} /></Field>}
                {b.type === 'COPY_CODE' && <Field className="sm:col-span-3" label={t('Coupon code')}><Input value={b.example ?? ''} maxLength={WA_LIMITS.code} placeholder="DIWALI10" onChange={(e) => setButton(i, { example: e.target.value.replace(/[^A-Za-z0-9]/g, '') })} /></Field>}
              </div>
            ))}
            {buttons.length < WA_LIMITS.buttons && <div><Button size="sm" variant="outline" onClick={() => setX({ ...x, buttons: [...buttons, { type: 'QUICK_REPLY', text: '' }] })}>{t('Add a button')}</Button></div>}
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <b className="text-sm">{t('How it looks')}</b>
          <WaPreview body={f.body} variables={variables} extras={extras} value={sample(t)} />
          {f.body && problems.length > 0 && <div className="text-sm"><b>{t('Correct this first:')}</b><ul className="mt-1 mb-0 list-disc pl-5">{problems.map((p) => <li key={p}>{t(p)}</li>)}</ul></div>}
        </div>
      </div>
      <Message kind="error">{err}</Message>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !!problems.length} onClick={() => void save(true)}>{busy ? t('Sending…') : t('Send to Meta for approval')}</Button>
        {!row?.atMeta && <Button variant="outline" disabled={busy || problems.some((p) => !p.startsWith('Add the photo'))} onClick={() => void save(false)}>{t('Save as a draft')}</Button>}
      </div>
    </StackCard>
  );
}
