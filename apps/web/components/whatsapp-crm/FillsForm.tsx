'use client';

import { useState } from 'react';
import { isMediaHeader, waBlanks, WA_HEADER_FILES } from '@ubos/shared';
import { Button, Field, Message } from '@/components/ui';
import { FillPicker } from '@/components/whatsapp/FillPicker';
import { StackCard } from '@/components/StackCard';
import { WaPreview } from '@/components/whatsapp/WaPreview';
import { apiUpload } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { FILL_CHOICES, fitBlanks, sample, WA_API, waApi, type WaTemplateRow } from '@/lib/whatsapp-crm';

/** What fills the blanks of a template that is approved already, and the file of its heading. Meta is not asked. */
export function FillsForm({ row, onDone, onClose }: { row: WaTemplateRow; onDone: (text: string) => void; onClose: () => void }) {
  const h = row.extras.header, buttons = row.extras.buttons ?? [], [variables, setVariables] = useState(fitBlanks(row.variables, row.body)), [header, setHeader] = useState(h?.fill ?? ''), [ends, setEnds] = useState(buttons.map((b) => b.fill ?? '')), [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const blankEnd = (i: number) => /\{\{1\}\}$/.test(buttons[i].url ?? ''), headBlank = h?.format === 'TEXT' && waBlanks(h.text ?? '') > 0, done = (v: string) => !!v && v !== 'text:';
  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (file) await apiUpload(`${WA_API}/templates/${row.id}/file?name=${encodeURIComponent(file.name)}`, new Blob([file], { type: 'application/octet-stream' }));
      await waApi(`/templates/${row.id}/fills`, 'PATCH', { variables, header: header || null, buttons: ends.map((e) => e || null) });
      onDone(t('Saved.'));
    } catch (e) { setErr(errorText(e)); setBusy(false); }
  };
  return (
    <StackCard title={t('What fills the blanks of {name}', { name: row.name })} actions={<Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {headBlank && <div><span className="mb-1 block text-sm font-medium">{t('Blank in the heading')}</span><FillPicker label={t('Blank in the heading')} value={header} choices={FILL_CHOICES} onChange={setHeader} /></div>}
          {isMediaHeader(h) && <Field label={t('File in the heading')} hint={row.file ? t('Now: {name}', { name: row.file.name ?? '' }) : t('Everybody who gets the message gets this file.')}><input type="file" className="text-sm" accept={WA_HEADER_FILES[h.format].types.join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
          {variables.map((v, i) => <div key={i}><span className="mb-1 block text-sm font-medium">{t('Blank {n}', { n: i + 1 })}</span><FillPicker label={t('Blank {n}', { n: i + 1 })} value={v} choices={FILL_CHOICES} onChange={(y) => setVariables(variables.map((z, k) => (k === i ? y : z)))} /></div>)}
          {buttons.map((b, i) => blankEnd(i) && <div key={i}><span className="mb-1 block text-sm font-medium">{t('End of the address of “{name}”', { name: b.text })}</span><FillPicker label={b.text} value={ends[i]} choices={FILL_CHOICES} onChange={(y) => setEnds(ends.map((z, k) => (k === i ? y : z)))} /></div>)}
          <Message kind="error">{err}</Message>
          <div><Button disabled={busy || !variables.every(done) || (headBlank && !done(header)) || !buttons.every((_, i) => !blankEnd(i) || done(ends[i]))} onClick={() => void save()}>{t('Save')}</Button></div>
        </div>
        <WaPreview body={row.body} variables={variables} extras={{ ...row.extras, header: h ? { ...h, fill: header } : undefined }} value={sample(t)} />
      </div>
    </StackCard>
  );
}
