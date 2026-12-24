'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { language, t } from '@/lib/i18n';
import { website, type WebsiteData } from '@/lib/website-admin';
import { AREA } from './BlockEditor';

/** First step: a name and a line about the business make a site with four pages. */
export function StartSite({ data, reload }: { data: WebsiteData; reload: () => Promise<void> }) {
  const [f, setF] = useState({ name: data.business?.name ?? '', about: '', language: language() === 'hi' ? 'hi' : 'en' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const make = async (ai: boolean) => { setErr(''); setBusy(ai ? 'ai' : 'plain'); try { await website('', 'POST', { ...f, ai }); await reload(); } catch (e) { setErr(errorText(e)); setBusy(''); } };
  return (
    <Card title={t('Make your website')}>
      <form onSubmit={(e) => { e.preventDefault(); make(data.aiOn); }} className="grid max-w-2xl gap-3">
        <Field label={t('Name of the business')}><Input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('Language of the site')}><Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} options={[['en', 'English'], ['hi', 'हिंदी']]} /></Field>
        {data.aiOn && <Field label={t('About the business')} hint={t('What you sell or do, for whom, where, and what is special. AI writes the pages from this; check them before you publish.')}><textarea className={AREA} rows={4} required minLength={10} maxLength={600} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></Field>}
        <div className="flex flex-wrap gap-2">
          {data.aiOn && <Button type="submit" disabled={!!busy}>{busy === 'ai' ? t('Writing… up to a minute') : t('Write it with AI')}</Button>}
          <Button variant={data.aiOn ? 'outline' : 'primary'} disabled={!!busy || !f.name.trim()} onClick={() => make(false)}>{busy === 'plain' ? t('Making…') : t('Start with sample pages')}</Button>
        </div>
        <p className="m-0 text-sm text-muted-foreground">{t('You get Home, About us, Services and Contact. Nobody sees it until you publish.')}</p>
        <Message kind="error">{err}</Message>
      </form>
    </Card>
  );
}
