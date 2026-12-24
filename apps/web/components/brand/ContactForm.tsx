'use client';

import { useState } from 'react';
import { letterheadMissing, regNoLabel, type BrandContact } from '@ubos/shared';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { brand, type KitView } from '@/lib/brand';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

const LABEL: Record<keyof BrandContact, string> = { legalName: 'Registered name', address: 'Address', phone: 'Phone', email: 'Email', website: 'Website', gstin: 'GSTIN', regNo: 'Registration no.' };
const MAX: Record<keyof BrandContact, number> = { legalName: 150, address: 300, phone: 40, email: 160, website: 160, gstin: 15, regNo: 40 };

/** Business details printed on cards and letters; says what the law wants on a company's letters. */
export function ContactForm({ view, canManage, reload }: { view: KitView; canManage: boolean; reload: () => Promise<void> }) {
  const [c, setC] = useState(view.kit.contact);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const label = (k: keyof BrandContact) => t(k === 'regNo' ? regNoLabel(view.entity) : LABEL[k]);
  const missing = letterheadMissing(view.entity, c);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { await brand('', 'PUT', { contact: c }); await reload(); setMsg({ kind: 'notice', text: t('Saved.') }); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); }
  };
  return (
    <Card title={t('Business details on cards and letters')}>
      {!!missing.length && <Message>{t(view.entity === 'llp' ? 'An LLP must print these on its letters, still empty:' : 'A company must print these on its letters, still empty:')} {missing.map(label).join(', ')}</Message>}
      <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
        {(Object.keys(LABEL) as (keyof BrandContact)[]).map((k) => <Field key={k} label={label(k)}><Input disabled={!canManage} type={k === 'email' ? 'email' : 'text'} maxLength={MAX[k]} value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></Field>)}
        {canManage && <div className="flex items-end"><Button type="submit">{t('Save details')}</Button></div>}
      </form>
      <Message kind={msg?.kind}>{msg?.text}</Message>
    </Card>
  );
}
