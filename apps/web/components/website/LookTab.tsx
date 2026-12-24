'use client';

import { useState } from 'react';
import { SITE_SOCIALS, type SiteInfo, type SiteSocial } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { website, type AdminSite } from '@/lib/website-admin';
import { PictureInput } from './PictureInput';

const LINES: [Exclude<keyof SiteInfo, 'socials' | 'logo'>, string, number][] = [
  ['tagline', 'Tagline (optional)', 120], ['phone', 'Phone', 30], ['whatsapp', 'WhatsApp number', 30], ['email', 'Email', 160], ['address', 'Address', 300], ['hours', 'Opening hours', 120], ['mapUrl', 'Google Maps link', 500], ['footer', 'Line at the bottom', 300],
];

/** Name, logo, colour, contact details and social links of the site. */
export function LookTab({ site, reload }: { site: AdminSite; reload: () => Promise<void> }) {
  const [f, setF] = useState({ name: site.name, slug: site.slug, color: site.color, language: site.language });
  const [info, setInfo] = useState(site.info);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { await website('', 'PATCH', { ...f, info }); await reload(); setMsg({ kind: 'notice', text: t('Saved.') }); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); }
  };
  return (
    <Card title={t('Look and contact details')}>
      <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
        <Field label={t('Name')}><Input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('Address on UBOS')} hint={site.url}><Input required maxLength={60} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></Field>
        <Field label={t('Colour')}><input type="color" className="h-10 w-16 cursor-pointer" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></Field>
        <Field label={t('Language of the site')}><Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value as 'en' | 'hi' })} options={[['en', 'English'], ['hi', 'हिंदी']]} /></Field>
        <div className="md:col-span-2"><PictureInput label={t('Logo')} value={info.logo} onChange={(logo) => setInfo({ ...info, logo })} /></div>
        {LINES.map(([k, label, max]) => <Field key={k} label={t(label)}><Input maxLength={max} type={k === 'email' ? 'email' : 'text'} value={info[k]} onChange={(e) => setInfo({ ...info, [k]: e.target.value })} /></Field>)}
        {(Object.keys(SITE_SOCIALS) as SiteSocial[]).map((k) => <Field key={k} label={SITE_SOCIALS[k]}><Input maxLength={500} placeholder="https://" value={info.socials[k] ?? ''} onChange={(e) => setInfo({ ...info, socials: { ...info.socials, [k]: e.target.value } })} /></Field>)}
        <div className="md:col-span-2"><Button type="submit">{t('Save')}</Button></div>
      </form>
      <Message kind={msg?.kind}>{msg?.text}</Message>
    </Card>
  );
}
