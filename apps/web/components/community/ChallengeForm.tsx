'use client';

import { useState } from 'react';
import { COMMUNITY } from '@ubos/shared';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { failText } from './types';

export function ChallengeForm({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [c, setC] = useState({ title: '', about: '', startsOn: istDay(new Date()), days: 21, needDays: 18, needsPhoto: false }), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await api(`/api/v1/community/${id}/challenges`, { method: 'POST', body: c }); onDone(); } catch (x) { setErr(failText(x)); setBusy(false); } };
  return (
    <Popup title={t('New challenge')} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <Message kind="error">{err}</Message>
        <Field label={t('Name')}><Input required minLength={3} maxLength={120} placeholder={t('For example: 21 days of yoga')} value={c.title} onChange={(e) => setC({ ...c, title: e.target.value })} /></Field>
        <Field label={t('What to do each day')}><textarea className="input" rows={3} maxLength={2000} value={c.about} onChange={(e) => setC({ ...c, about: e.target.value })} /></Field>
        <div className="flex flex-wrap gap-3">
          <Field label={t('Starts on')}><Input type="date" required value={c.startsOn} onChange={(e) => setC({ ...c, startsOn: e.target.value })} /></Field>
          <Field label={t('Runs for days')}><Input type="number" required className="w-28" min={1} max={COMMUNITY.maxDays} value={c.days || ''} onChange={(e) => { const days = Number(e.target.value); setC({ ...c, days, needDays: Math.min(c.needDays, days || 1) }); }} /></Field>
          <Field label={t('Days needed to finish')}><Input type="number" required className="w-28" min={1} max={c.days || 1} value={c.needDays || ''} onChange={(e) => setC({ ...c, needDays: Number(e.target.value) })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.needsPhoto} onChange={(e) => setC({ ...c, needsPhoto: e.target.checked })} />{t('Each check-in needs a photo')}</label>
        <p className="m-0 text-sm text-muted-foreground">{t('The days cannot be changed afterwards, so that it stays fair. You can end it early.')}</p>
        <div><Button type="submit" disabled={busy}>{t('Start the challenge')}</Button></div>
      </form>
    </Popup>
  );
}
