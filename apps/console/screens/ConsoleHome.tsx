'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, platformApi } from '@ubos/ui/api';
import { askConfirm } from '@ubos/ui/Dialogs';
import { Icon } from '@ubos/ui/Icon';
import { PageHeader } from '@ubos/ui/kit';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { AppReviews } from '../components/AppReviews';
import { ConsoleShell } from '../components/ConsoleShell';
import { CustomerDomains } from '../components/CustomerDomains';
import { CustomerProfile } from '../components/CustomerProfile';
import { Dashboard } from '../components/Dashboard';
import { Invoices } from '../components/Invoices';
import { LinkTabs } from '../components/layout';
import { Licences } from '../components/Licences';
import { Offers } from '../components/Offers';
import { SetupPartners } from '../components/SetupPartners';
import { Onboard } from '../components/Onboard';
import { Orders } from '../components/Orders';
import { Organizations } from '../components/Organizations';
import { OwnerProfile } from '../components/OwnerProfile';
import { Pricing } from '../components/Pricing';
import { SalesInbox } from '../components/SalesInbox';
import { SalesLeads } from '../components/SalesLeads';
import { Security } from '../components/Security';
import { SelfHosted } from '../components/SelfHosted';
import { SettingsPage } from '../components/SettingsPage';
import { SubscriptionDialog } from '../components/SubscriptionDialog';
import { Usage } from '../components/Usage';
import { WebsiteFeatures } from '../components/WebsiteFeatures';
import { WebsiteStats } from '../components/WebsiteStats';
import { DASHBOARD_PATH, followUps, type Dash } from '../lib/dashboard';
import { PAGES, pageHref } from '../lib/nav';
import { consolePath } from '../lib/paths';
import { useRoute } from '../lib/route';
import type { Metrics, Plan, Tenant } from '../lib/tenants';

/** The Platform Console: the frame, the data every page shares, and the page the address points at. */
export default function ConsolePage() {
  const router = useRouter();
  const qc = useQueryClient();
  const route = useRoute();
  const [name, setName] = useState('');
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Tenant | null>(null);
  // Bumped when a customer's subscription changes here, so their open page reads it again.
  const [version, setVersion] = useState(0);
  const { data: dash } = usePlatform<Dash>(DASHBOARD_PATH);

  const load = useCallback(async () => {
    try {
      setName((await platformApi<{ name: string }>('/platform/v1/auth/me')).name);
      const [t, m, p] = await Promise.all([
        platformApi<Tenant[]>('/platform/v1/tenants'),
        platformApi<Metrics>('/platform/v1/metrics'),
        platformApi<Plan[]>('/platform/v1/plans'),
      ]);
      setTenants(t);
      setMetrics(m);
      setPlans(p);
      setError('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return router.replace(consolePath('/login'));
      setError(e instanceof Error ? e.message : 'Failed');
    }
  }, [router]);
  useEffect(() => { load(); }, [load]);
  /** After a change: the lists, and the numbers on the Dashboard and in the menu. */
  const refresh = useCallback(() => { load(); qc.invalidateQueries({ queryKey: platformKey(DASHBOARD_PATH) }); }, [load, qc]);

  const setStatus = async (t: Tenant, status: 'active' | 'suspended') => {
    if (status === 'suspended' && !await askConfirm(`Suspend ${t.name}? Their users will be locked out until you reactivate.`)) return;
    try { await platformApi(`/platform/v1/tenants/${t.id}/status`, { method: 'PATCH', body: { status } }); refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
  };
  const signOut = async () => {
    await platformApi('/platform/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    router.replace(consolePath('/login'));
  };

  const { page, id } = route;
  const tab = route.tab ?? '';
  const def = PAGES[page];
  const customer = page === 'organizations' && id;
  return (
    <ConsoleShell route={route} name={name} orgs={tenants ?? []} counts={dash ? { orders: dash.pending.count, licences: followUps(dash), usage: dash.videoFull } : {}} onSignOut={signOut}>
      {!customer && <PageHeader title={def.title} note={def.note} actions={(page === 'organizations' || page === 'dashboard') && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" className="ic" />Onboard company</button>} />}
      {error && <div className="error" role="alert">{error}</div>}
      {def.tabs && page !== 'settings' && <LinkTabs label={def.title} tabs={def.tabs} active={tab} href={(t) => pageHref(page, t)} />}
      {page === 'dashboard' && <Dashboard />}
      {page === 'visitors' && <WebsiteStats />}
      {page === 'leads' && (tab === 'crm' ? <SalesInbox /> : <SalesLeads />)}
      {page === 'orders' && <Orders onChanged={refresh} />}
      {page === 'invoices' && <Invoices />}
      {page === 'offers' && <Offers tenants={tenants ?? []} />}
      {page === 'partners' && <SetupPartners tab={tab} />}
      {page === 'licences' && <Licences />}
      {page === 'usage' && <Usage onChanged={refresh} />}
      {page === 'pricing' && <Pricing tab={tab} onChanged={refresh} />}
      {page === 'apps' && <AppReviews />}
      {page === 'features' && <WebsiteFeatures />}
      {page === 'domains' && <CustomerDomains />}
      {page === 'selfhost' && <SelfHosted />}
      {page === 'security' && <Security tab={tab} />}
      {page === 'settings' && <SettingsPage tab={tab} plans={plans} />}
      {page === 'profile' && <OwnerProfile tab={tab} onName={setName} />}
      {page === 'organizations' && !id && <Organizations tenants={tenants} metrics={metrics} failed={!!error} onEdit={setEditing} />}
      {customer && <CustomerProfile key={`${id}:${version}`} id={id} tab={tab} tenant={tenants?.find((t) => t.id === id)} onSaved={refresh} onSubscription={setEditing} onStatus={setStatus} />}
      {editing && <SubscriptionDialog t={editing} plans={plans} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setVersion((v) => v + 1); refresh(); }} />}
      {adding && <Onboard plans={plans} onClose={() => setAdding(false)} onDone={() => { setAdding(false); refresh(); }} />}
    </ConsoleShell>
  );
}
