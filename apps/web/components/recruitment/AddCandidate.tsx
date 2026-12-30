'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { recruit, uploadResume } from '@/lib/recruitment';

export const RESUME_TYPES = '.pdf,.doc,.docx,.jpg,.jpeg,.png';

/** Adds somebody who did not come through the page: a walk-in, a call, a friend of the team. */
export function AddCandidate({ jobId, onDone, onClose }: { jobId: string; onDone: (id: string) => void; onClose: () => void }) {
  const [f, setF] = useState({ name: '', mobile: '', email: '', city: '', years: '', source: 'manual' }), [file, setFile] = useState<File | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const { id } = await recruit<{ id: string }>(`/jobs/${jobId}/candidates`, 'POST', { ...f, years: f.years ? Number(f.years) : null });
      // The person is saved already, so a refused file is told on their page and not here.
      if (file) await uploadResume(id, file).catch(() => undefined);
      onDone(id);
    } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Card title={t('Add a candidate')} actions={<Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <Message kind="error">{err}</Message>
        <Field label={t('Name')} className="sm:col-span-2"><Input required minLength={2} maxLength={120} value={f.name} onChange={put('name')} /></Field>
        <Field label={t('Mobile number')}><Input required type="tel" maxLength={20} value={f.mobile} onChange={put('mobile')} /></Field>
        <Field label={t('Email')}><Input type="email" maxLength={160} value={f.email} onChange={put('email')} /></Field>
        <Field label={t('City')}><Input maxLength={80} value={f.city} onChange={put('city')} /></Field>
        <Field label={t('Experience (years)')}><Input type="number" min={0} max={60} step="0.5" value={f.years} onChange={put('years')} /></Field>
        <Field label={t('How they came')}><Select value={f.source} onChange={put('source')} options={[['manual', t('Direct')], ['referral', t('Recommended by someone')]]} /></Field>
        <Field label={t('Résumé')}><input className="input" type="file" accept={RESUME_TYPES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
        <div className="sm:col-span-2"><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Add')}</Button></div>
      </form>
    </Card>
  );
}
