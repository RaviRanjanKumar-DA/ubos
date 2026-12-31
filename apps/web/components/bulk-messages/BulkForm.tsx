'use client';

import { useState } from 'react';
import { StackCard } from '@/components/StackCard';
import { Button, Message, Tabs } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { BULK_API, bulkApi, EMPTY_BULK, textMissing, toForm, whoMissing, type BulkDetail, type BulkInput, type BulkOptions, type PastedResult } from '@/lib/bulk-messages';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { SendStep } from './SendStep';
import { TextStep } from './TextStep';
import { WhoStep } from './WhoStep';

type Step = 'who' | 'text' | 'send';

/** Writing a bulk message in three steps. Every step is saved as a draft, so nothing is lost. */
export function BulkForm({ draft, o, onSaved, onClose, onStarted }: { draft: BulkDetail | null; o: BulkOptions; onSaved: () => void; onClose: () => void; onStarted: (id: string, text: string) => void }) {
  const firstChannel = (['whatsapp', 'email', 'sms'] as const).find((c) => o.channels[c]?.connected) ?? 'whatsapp';
  const [id, setId] = useState(draft?.id ?? null), [f, setF] = useState<BulkInput>(draft ? toForm(draft) : { ...EMPTY_BULK, channel: firstChannel }), [step, setStep] = useState<Step>('who');
  const [paste, setPaste] = useState(''), [listed, setListed] = useState(draft?.listed ?? 0), [columns, setColumns] = useState<string[]>(draft?.columns ?? []), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const set = (x: Partial<BulkInput>) => setF((v) => ({ ...v, ...x }));
  const tpl = o.templates.find((x) => x.id === f.templateId);
  const save = async (x: Partial<BulkInput> = {}) => {
    const { templateId, fill, ...rest } = { ...f, ...x }, body = { ...rest, templateId, fill: fill.some((v) => !v || v === 'text:') ? [] : fill, subject: rest.subject?.trim() || null, body: rest.body?.trim() || null };
    if (id) { await bulkApi(`/${id}`, 'PATCH', body); return id; }
    const r = await bulkApi<{ id: string }>('', 'POST', body); setId(r.id); return r.id;
  };
  const go = async (next: Step) => {
    const no = (next !== 'who' ? whoMissing(f, listed > 0 || !!paste.trim()) : null) ?? (next === 'send' ? textMissing(f, tpl) : null);
    if (no) return setMsg({ kind: 'error', text: t(no) });
    setBusy(true); setMsg(null);
    try {
      const at = await save();
      if (f.audience.kind === 'numbers' && paste.trim()) {
        const r = await apiUpload<PastedResult>(`${BULK_API}/${at}/people`, new Blob([paste], { type: 'application/octet-stream' }));
        setListed(r.people); setColumns(r.columns); setPaste('');
        setMsg({ kind: 'notice', text: t('{people} people are on the list. {invalid} lines had no correct number or email, {twice} came twice.', { people: r.people, invalid: r.invalid, twice: r.twice }) });
      }
      setStep(next); onSaved();
    } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); }
    setBusy(false);
  };
  const remove = async () => { if (id) await api(`${BULK_API}/${id}`, { method: 'DELETE' }).catch(() => undefined); onSaved(); onClose(); };
  return (
    <StackCard title={draft ? draft.name : t('New bulk message')} actions={<Button variant="ghost" size="sm" onClick={onClose}>{t('Back to the list')}</Button>}>
      <Tabs value={step} onChange={(v) => void go(v)} items={[['who', `1. ${t('Who')}`], ['text', `2. ${t('Message')}`], ['send', `3. ${t('Check and send')}`]]} />
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {step === 'who' && <WhoStep f={f} set={set} o={o} listed={listed} paste={paste} setPaste={setPaste} />}
      {step === 'text' && <TextStep f={f} set={set} o={o} columns={columns} />}
      {step === 'send' && id && <SendStep id={id} f={f} set={set} save={async (x) => { await save(x); }} template={tpl} onStarted={(text) => onStarted(id, text)} />}
      <div className="flex flex-wrap gap-2">
        {step !== 'who' && <Button variant="outline" disabled={busy} onClick={() => setStep(step === 'send' ? 'text' : 'who')}>{t('Back')}</Button>}
        {step !== 'send' && <Button disabled={busy} onClick={() => void go(step === 'who' ? 'text' : 'send')}>{busy ? t('Saving…') : t('Next')}</Button>}
        {id && <Button variant="ghost" disabled={busy} onClick={() => void remove()}>{t('Delete the draft')}</Button>}
      </div>
    </StackCard>
  );
}
