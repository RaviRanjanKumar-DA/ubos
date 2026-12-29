'use client';

import { useState } from 'react';
import { Badge, Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { EINV, send, type EinvoiceStart, type GstinSetting, type Turnover } from '@/lib/tax-docs';

/** Per GSTIN: whether e-invoices are needed, from which day, and the address the portals get. */
export function EinvoiceSettings({ d, onAddress, reload }: { d: EinvoiceStart; onAddress: (gstin: string) => void; reload: () => void }) {
  const [err, setErr] = useState('');
  const save = async (s: GstinSetting, change: Partial<GstinSetting>) => { setErr(''); try { await send(`${EINV}/settings`, { ...s, ...change }, 'PUT'); reload(); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={t('Do we need e-invoices?')}>
      <p className="mt-0 text-sm text-muted-foreground">{t('The law asks for them when turnover was above ₹5 crore in any year since 2017-18, for bills to other GSTINs and for exports. Bills to people without a GSTIN need none. Ask your accountant if you are not sure.')}</p>
      <Message kind="error">{err}</Message>
      {d.settings.map((s) => (
        <div key={s.gstin} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={s.gstin} hint={s.eInvoice === 'over10' ? t('The portal takes bills only up to 30 days old.') : undefined}><Select value={s.eInvoice} options={[['none', t('Not needed, up to ₹5 crore')], ['over5', t('Needed, above ₹5 crore')], ['over10', t('Needed, ₹10 crore or more')]]} onChange={(e) => void save(s, { eInvoice: e.target.value as Turnover })} /></Field>
          {s.eInvoice !== 'none' && <Field label={t('For bills from')}><Input type="date" value={s.from ?? ''} onChange={(e) => e.target.value && void save(s, { from: e.target.value })} /></Field>}
          {s.eInvoice !== 'none' && <div className="flex items-center gap-2 pb-1">{!d.addresses.some((a) => a.gstin === s.gstin) && <Badge tone="warn">{t('Address missing')}</Badge>}<Button size="sm" variant="outline" onClick={() => onAddress(s.gstin)}>{t('Our address')}</Button></div>}
        </div>
      ))}
    </Card>
  );
}
