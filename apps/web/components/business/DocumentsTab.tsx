'use client';

import { useState } from 'react';
import { BUSINESS_DOC_TYPES, EVIDENCE_MAX_BYTES } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { biz, dayText, openPaper, replacePaper, uploadPaper, type Paper } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.docx,.xlsx,.csv,.txt';
const TYPES: [string, string][] = Object.entries(BUSINESS_DOC_TYPES).map(([k, v]) => [k, v]);
const EMPTY = { id: '', docType: 'pan', title: '', number: '', expiresOn: '' };

function Expiry({ p }: { p: Paper }) {
  if (!p.expiresOn || p.daysLeft === null) return <span className="text-muted-foreground">{t('No expiry')}</span>;
  const tone = p.daysLeft < 0 ? 'bad' : p.daysLeft <= 30 ? 'warn' : 'ok';
  return <Badge tone={tone}>{p.daysLeft < 0 ? t('Expired on {date}', { date: dayText(p.expiresOn) }) : dayText(p.expiresOn)}</Badge>;
}

/** The locker: business papers kept encrypted, with a reminder before one expires. */
export function DocumentsTab({ rows, canManage, reload }: { rows: Paper[] | null; canManage: boolean; reload: () => void }) {
  const [f, setF] = useState<typeof EMPTY | null>(null);
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<File | null>(null);
  const run = async (job: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await job(); return true; } catch (x) { setErr(errorText(x)); return false; } finally { setBusy(false); } };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f) return;
    if (chosen && chosen.size > EVIDENCE_MAX_BYTES) { setErr(t('Choose a file under 10 MB')); return; }
    const title = f.title.trim() || t(BUSINESS_DOC_TYPES[f.docType as keyof typeof BUSINESS_DOC_TYPES]);
    const ok = await run(async () => {
      let id = f.id;
      if (!id) { id = (await uploadPaper(chosen!, f.docType, title)).id; setF({ ...f, id }); } else if (chosen) await replacePaper(id, chosen);
      // A number left empty while editing keeps the saved one.
      await biz(`/documents/${id}`, 'PUT', { docType: f.docType, title, expiresOn: f.expiresOn || null, ...(f.number.trim() ? { number: f.number.trim() } : {}) });
    });
    reload();
    if (ok) { setF(null); setNumbers({}); }
  };
  const show = (p: Paper) => run(async () => { const r = await biz<{ number: string | null }>(`/documents/${p.id}/number`); setNumbers((n) => ({ ...n, [p.id]: r.number ?? '' })); });
  const remove = async (p: Paper) => { if (await askConfirm(t('Remove this paper? The file is deleted and cannot be brought back.'))) { await run(() => biz(`/documents/${p.id}`, 'DELETE')); reload(); } };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind="error">{err}</Message>
      {f && (
        <Card title={f.id ? t('Change paper') : t('Add a paper')}>
          <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
            <Field label={t('Type')}><Select value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })} options={TYPES.map(([k, v]) => [k, t(v)])} /></Field>
            <Field label={t('Name')}><Input maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={t(BUSINESS_DOC_TYPES[f.docType as keyof typeof BUSINESS_DOC_TYPES])} /></Field>
            <Field label={t('Number (optional)')} hint={f.id ? t('Leave empty to keep the saved number.') : t('Kept encrypted.')}><Input maxLength={60} autoComplete="off" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
            <Field label={t('Valid until (optional)')} hint={t('You are reminded 30 days and 7 days before.')}><Input type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /></Field>
            <Field label={f.id ? t('New file (optional)') : t('File')} hint={t('PDF, photo, Word or Excel, up to 10 MB.')}><Input type="file" accept={ACCEPT} required={!f.id} onChange={(e) => setChosen(e.target.files?.[0] ?? null)} /></Field>
            <div className="flex items-end gap-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button><Button variant="ghost" onClick={() => setF(null)}>{t('Cancel')}</Button></div>
          </form>
        </Card>
      )}
      <Card title={t('Business papers')} actions={canManage && !f && <Button size="sm" onClick={() => { setChosen(null); setF(EMPTY); }}>{t('Add a paper')}</Button>}>
        <DataTable rows={rows} rowKey={(p) => p.id} empty={t('No papers yet. Add your PAN, GST certificate and licences to keep them in one safe place.')} columns={[
          { key: 'n', label: t('Name'), render: (p) => <><b>{p.title}</b><div className="text-xs text-muted-foreground">{t(BUSINESS_DOC_TYPES[p.docType])}</div></> },
          { key: 'no', label: t('Number'), render: (p) => (numbers[p.id] ? <span className="font-mono">{numbers[p.id]}</span> : p.numberLast4 ? <>•••• {p.numberLast4}{canManage && <Button variant="ghost" size="sm" onClick={() => show(p)}>{t('Show')}</Button>}</> : '—') },
          { key: 'e', label: t('Valid until'), render: (p) => <Expiry p={p} /> },
          { key: 'a', label: '', align: 'right', render: (p) => (
            <div className="flex flex-wrap justify-end gap-1">
              <Button variant="outline" size="sm" onClick={() => run(() => openPaper(p))}>{t('Download')}</Button>
              {canManage && <Button variant="ghost" size="sm" onClick={() => { setChosen(null); setF({ id: p.id, docType: p.docType, title: p.title, number: '', expiresOn: p.expiresOn ?? '' }); }}>{t('Change')}</Button>}
              {canManage && <Button variant="ghost" size="sm" onClick={() => remove(p)}>{t('Remove')}</Button>}
            </div>
          ) },
        ]} />
      </Card>
    </div>
  );
}
