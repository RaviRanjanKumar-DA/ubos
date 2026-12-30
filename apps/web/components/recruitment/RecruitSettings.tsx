'use client';

import { useState } from 'react';
import { OFFER_FIELDS } from '@ubos/shared';
import { Button, Card, Field, Input } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { recruit, type RecruitHome, type Say } from '@/lib/recruitment';

export function RecruitSettings({ home, onDone }: { home: RecruitHome; onDone: Say }) {
  const [about, setAbout] = useState(home.setting.about ?? ''), [months, setMonths] = useState(String(home.setting.keepMonths)), [offer, setOffer] = useState(home.setting.offerText ?? home.readyOffer), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await recruit('/setting', 'PUT', { about: about || null, keepMonths: Number(months), offerText: offer.trim() === home.readyOffer.trim() ? null : offer }); onDone({ kind: 'notice', text: t('Saved.') }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Card title={t('Jobs page')}><Field label={t('About your business')} hint={t('Shown above your open jobs.')}><textarea className="input" rows={4} maxLength={1000} value={about} onChange={(e) => setAbout(e.target.value)} /></Field></Card>
      <Card title={t('Privacy')}><Field label={t('Erase people who were not hired after (months)')} hint={t('Counted from the last step. The résumé, notes and interviews go too, and nothing can bring them back.')} className="max-w-sm"><Input type="number" min={1} max={36} required value={months} onChange={(e) => setMonths(e.target.value)} /></Field></Card>
      <Card title={t('Offer letter text')} actions={<Button size="sm" variant="ghost" onClick={() => setOffer(home.readyOffer)}>{t('Back to the ready text')}</Button>}>
        <Field label={t('Text')} hint={`${t('These are filled in by themselves:')} ${OFFER_FIELDS.map((x) => `{{${x}}}`).join(' ')}`}><textarea className="input" rows={16} maxLength={8000} value={offer} onChange={(e) => setOffer(e.target.value)} /></Field>
        <p className="mb-0 mt-2 text-sm text-muted-foreground">{t('An offer letter does not replace the appointment letter that the labour law asks for. Let your adviser check your text once.')}</p>
      </Card>
      <div><Button type="submit" disabled={busy}>{t('Save')}</Button></div>
    </form>
  );
}
