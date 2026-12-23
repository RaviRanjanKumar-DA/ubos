'use client';

import { Message } from '@ubos/ui/kit';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { PAGES, pageHref } from '../lib/nav';
import { bankReady, companyReady, type Settings } from '../lib/settings';
import type { Plan } from '../lib/tenants';
import { CallingAccount } from './CallingAccount';
import { KeyRotation } from './KeyRotation';
import { LinkTabs, TabPanels } from './layout';
import { PaymentGateways } from './PaymentGateways';
import { PushAccount } from './PushAccount';
import { RemindersForm } from './RemindersForm';
import { CompanyForm, InvoicingForm } from './SellerForms';
import { SignupSettings } from './SignupSettings';

const PATH = '/platform/v1/settings';

/** Settings: one short tab per part, each with its own Save. Tabs still missing something say so. */
export function SettingsPage({ tab, plans }: { tab: string; plans: Plan[] }) {
  const qc = useQueryClient();
  const { data: s, error } = usePlatform<Settings>(PATH);
  const onSaved = (next: Settings) => qc.setQueryData(platformKey(PATH), next);
  const wait = error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  return (
    <>
      <LinkTabs label="Settings" tabs={PAGES.settings.tabs!} active={tab} href={(t) => pageHref('settings', t)}
        flags={s ? { company: companyReady(s) ? undefined : 'To fill', invoicing: bankReady(s) ? undefined : 'To fill' } : {}} />
      <div className="max-w-4xl">
        <TabPanels active={tab} panels={{
          company: () => (s ? <CompanyForm s={s} onSaved={onSaved} /> : wait),
          invoicing: () => (s ? <InvoicingForm s={s} onSaved={onSaved} /> : wait),
          payment: () => <PaymentGateways />,
          calling: () => <CallingAccount />,
          push: () => <PushAccount />,
          signup: () => <SignupSettings plans={plans} />,
          reminders: () => (s ? <RemindersForm s={s} onSaved={onSaved} /> : wait),
          encryption: () => <KeyRotation />,
        }} />
      </div>
    </>
  );
}
