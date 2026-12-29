'use client';

import { useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { EinvoiceTab } from '@/components/tax-docs/EinvoiceTab';
import { EwayTab } from '@/components/tax-docs/EwayTab';
import { PageHeader, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';

/** E-invoices and e-way bills through the government's free bulk upload (8.22). */
export default function TaxDocsPage() {
  const { version } = useShell();
  const [tab, setTab] = useState<'einvoice' | 'eway'>('einvoice');
  useEffect(() => { if (new URLSearchParams(window.location.search).get('tab') === 'eway') setTab('eway'); }, []);
  return (
    <>
      <PageHeader title={t('E-invoices & e-way bills')} note={t('UBOS makes the file, you upload it on the free government portal, and the number comes back here.')} />
      <Tabs value={tab} onChange={setTab} items={[['einvoice', t('E-invoices')], ['eway', t('E-way bills')]]} />
      <div className="mt-4">{tab === 'einvoice' ? <EinvoiceTab version={version} /> : <EwayTab version={version} />}</div>
    </>
  );
}
