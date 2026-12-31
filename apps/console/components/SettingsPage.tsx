'use client';

import { Message } from '@ubos/ui/kit';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { openTabs, pageHref } from '../lib/nav';
import { bankReady, companyReady, type Settings } from '../lib/settings';
import type { Plan } from '../lib/tenants';
import { Editable, useAccess, useCan } from './Access';
import { CallingAccount } from './CallingAccount';
import { Connections } from './Connections';
import { KeyRotation } from './KeyRotation';
import { LinkTabs, TabPanels } from './layout';
import { LegalPages } from './LegalPages';
import { PaymentGateways } from './PaymentGateways';
import { PushAccount } from './PushAccount';
import { RemindersForm } from './RemindersForm';
import { CompanyForm, InvoicingForm } from './SellerForms';
import { SignupSettings } from './SignupSettings';

const PATH = '/platform/v1/settings';

/** Settings: one short tab per part, each with its own Save. Tabs still missing something say so. */
export function SettingsPage({ tab, plans }: { tab: string; plans: Plan[] }) {
  const qc = useQueryClient();
  const { data: s, error } = usePlatform<Settings>(useCan('settings.view') ? PATH : null);
  const tabs = openTabs('settings', useAccess());
  const onSaved = (next: Settings) => qc.setQueryData(platformKey(PATH), next);
  const wait = error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  return (
    <>
      <LinkTabs label="Settings" tabs={tabs} active={tab} href={(t) => pageHref('settings', t)}
        flags={s ? { company: companyReady(s) ? undefined : 'To fill', invoicing: bankReady(s) ? undefined : 'To fill' } : {}} />
      <div className="max-w-4xl">
        <TabPanels active={tab} panels={{
          company: () => <Editable need="settings.manage">{(s ? <CompanyForm s={s} onSaved={onSaved} /> : wait)}</Editable>,
          invoicing: () => <Editable need="settings.manage">{(s ? <InvoicingForm s={s} onSaved={onSaved} /> : wait)}</Editable>,
          payment: () => <Editable need="gateway.manage"><PaymentGateways /></Editable>,
          connections: () => <Editable need="keys.manage"><Connections /></Editable>,
          legal: () => <Editable need="settings.manage"><LegalPages /></Editable>,
          calling: () => <Editable need="settings.manage"><CallingAccount /></Editable>,
          push: () => <Editable need="settings.manage"><PushAccount /></Editable>,
          signup: () => <Editable need="settings.manage"><SignupSettings plans={plans} /></Editable>,
          reminders: () => <Editable need="settings.manage">{(s ? <RemindersForm s={s} onSaved={onSaved} /> : wait)}</Editable>,
          encryption: () => <Editable need="keys.manage"><KeyRotation /></Editable>,
        }} />
      </div>
    </>
  );
}
