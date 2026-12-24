'use client';

import { useState } from 'react';
import { CERTIFICATE_STYLES, DEFAULT_LOOK, type CertificateLook, type CertificateStyle } from '@ubos/shared';
import { api, API_URL, ApiError, session } from '@/lib/api';
import { t } from '@/lib/i18n';
import { askConfirm } from '@/components/Dialogs';
import { Button, Card, Empty, Field, Input, Message, Select } from '@/components/ui';
import { CertificateSheet } from './CertificateSheet';

export interface Design { id: string; name: string; look: CertificateLook }
export const logoUrl = () => `${API_URL}/public/certificates/${encodeURIComponent(session.get()?.tenant ?? '')}/logo`;
const sample = { name: 'Asha Verma', course: 'Digital Marketing Basics', number: 'C-00001', code: 'ABCD-EFGH-2345', issuedOn: new Date().toISOString().slice(0, 10) };

function DesignForm({ design, organization, hasLogo, onDone, onCancel }: { design: Design | null; organization: string; hasLogo: boolean; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(design?.name ?? t('Course certificate'));
  const [look, setLook] = useState<CertificateLook>(design?.look ?? DEFAULT_LOOK);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const text = (k: 'heading' | 'intro' | 'line' | 'signer1' | 'signer1Title' | 'signer2' | 'signer2Title', label: string, max: number, required = false) => (
    <Field label={t(label)}><Input required={required} maxLength={max} value={look[k] ?? ''} onChange={(e) => setLook({ ...look, [k]: e.target.value })} /></Field>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(`/api/v1/certificates/designs${design ? `/${design.id}` : ''}`, { method: design ? 'PUT' : 'POST', body: { name, look } }); onDone(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not save')); }
    setBusy(false);
  };
  return (
    <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]" onSubmit={save}>
      <Card title={design ? t('Change the design') : t('New design')}>
        <div className="flex flex-col gap-3">
          <Field label={t('Name of the design')}><Input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Style')}><Select value={look.style} options={Object.entries(CERTIFICATE_STYLES).map(([k, l]) => [k, t(l)])} onChange={(e) => setLook({ ...look, style: e.target.value as CertificateStyle })} /></Field>
            <Field label={t('Colour')}><Input type="color" value={look.color} onChange={(e) => setLook({ ...look, color: e.target.value })} /></Field>
          </div>
          {text('heading', 'Heading', 60, true)}
          {text('intro', 'Line above the name', 120)}
          {text('line', 'Line below the name', 160)}
          <div className="grid grid-cols-2 gap-3">{text('signer1', 'Signed by (left)', 60)}{text('signer1Title', 'Their post', 60)}{text('signer2', 'Signed by (right)', 60)}{text('signer2Title', 'Their post', 60)}</div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={look.showLogo} onChange={(e) => setLook({ ...look, showLogo: e.target.checked })} /><span>{t('Show the logo')}<span className="block text-xs text-muted-foreground">{hasLogo ? t('The logo of your customer portal') : t('Add your logo under Customer portal and it shows here')}</span></span></label>
          <Message kind="error">{err}</Message>
          <div className="flex gap-2"><Button type="submit" disabled={busy}>{t('Save')}</Button><Button variant="ghost" onClick={onCancel}>{t('Go back')}</Button></div>
          {design && <p className="m-0 text-xs text-muted-foreground">{t('Certificates already given stay as they are.')}</p>}
        </div>
      </Card>
      <div className="shadow"><CertificateSheet s={{ ...sample, organization, look, logoUrl: hasLogo ? logoUrl() : null }} /></div>
    </form>
  );
}

export function Designs({ designs, organization, hasLogo, onChange }: { designs: Design[]; organization: string; hasLogo: boolean; onChange: () => void }) {
  const [open, setOpen] = useState<Design | 'new' | null>(null);
  const [err, setErr] = useState('');
  if (open) return <DesignForm design={open === 'new' ? null : open} organization={organization} hasLogo={hasLogo} onDone={() => { setOpen(null); onChange(); }} onCancel={() => setOpen(null)} />;
  const remove = async (d: Design) => {
    if (!(await askConfirm(t('Remove this design? Certificates already given stay as they are.'), t('Remove')))) return;
    try { await api(`/api/v1/certificates/designs/${d.id}`, { method: 'DELETE' }); onChange(); } catch (x) { setErr(x instanceof ApiError ? x.message : t('Could not save')); }
  };
  return (
    <Card title={t('Designs')} actions={<Button size="sm" onClick={() => setOpen('new')}>{t('New design')}</Button>}>
      <Message kind="error">{err}</Message>
      {!designs.length && <Empty>{t('Make a design first. Then give certificates with it.')}</Empty>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {designs.map((d) => (
          <div key={d.id} className="flex flex-col gap-2">
            <div className="shadow"><CertificateSheet s={{ ...sample, organization, look: d.look, logoUrl: hasLogo ? logoUrl() : null }} /></div>
            <div className="flex items-center justify-between gap-2 text-sm"><b>{d.name}</b><span className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setOpen(d)}>{t('Change')}</Button><Button size="sm" variant="ghost" onClick={() => remove(d)}>{t('Remove')}</Button></span></div>
          </div>
        ))}
      </div>
    </Card>
  );
}
