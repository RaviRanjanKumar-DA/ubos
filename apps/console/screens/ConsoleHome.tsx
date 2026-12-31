'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { consoleAllows, type ConsolePermission } from '@ubos/shared';
import { ApiError, platformApi } from '@ubos/ui/api';
import { askConfirm } from '@ubos/ui/Dialogs';
import { Icon } from '@ubos/ui/Icon';
import { Message, PageHeader } from '@ubos/ui/kit';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { AccessProvider, Editable } from '../components/Access';
import { AppReviews } from '../components/AppReviews';
import { ConsoleShell } from '../components/ConsoleShell';
import { CustomerDomains } from '../components/CustomerDomains';
import { CustomerProfile } from '../components/CustomerProfile';
import { Dashboard } from '../components/Dashboard';
import { FirstSignIn } from '../components/FirstSignIn';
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
import { Team } from '../components/Team';
import { Usage } from '../components/Usage';
import { WebsiteFeatures } from '../components/WebsiteFeatures';
import { WebsiteStats } from '../components/WebsiteStats';
import { DASHBOARD_PATH, followUps, type Dash } from '../lib/dashboard';
import { PAGES, allowedRoute, openTabs, pageHref } from '../lib/nav';
import { consolePath } from '../lib/paths';
import { useRoute } from '../lib/route';
import type { Metrics, Plan, Tenant } from '../lib/tenants';

interface Me { name: string; roleName: string; totpEnabled: boolean; permissions: string[]; setup: 'password' | '2fa' | null }
const ME_PATH = '/platform/v1/auth/me';

/** Who is signed in decides everything else: what opens, or what a new person still has to set up. */
export default function ConsolePage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: me, error, refetch } = usePlatform<Me>(ME_PATH);
  useEffect(() => { if (error?.status === 401) router.replace(consolePath('/login')); }, [error, router]);
  const signOut = async () => {
    await platformApi('/platform/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    router.replace(consolePath('/login'));
  };
  if (!me) return error && error.status !== 401 ? <div className="p-6"><Message kind="error">{error.message}</Message></div> : null;
  if (me.setup) return <FirstSignIn step={me.setup} name={me.name} onDone={refetch} onSignOut={signOut} />;
  return <AccessProvider value={me.permissions}><Console me={me} onSignOut={signOut} onName={refetch} /></AccessProvider>;
}

/** The Platform Console: the frame, the data every page shares, and the page the address points at. */
function Console({ me, onSignOut, onName }: { me: Me; onSignOut: () => void; onName: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const asked = useRoute();
  const have = me.permissions;
  const route = allowedRoute(asked, have);
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Tenant | null>(null);
  // Bumped when a customer's subscription changes here, so their open page reads it again.
  const [version, setVersion] = useState(0);
  const { data: dash } = usePlatform<Dash>(have.includes('dashboard.view') ? DASHBOARD_PATH : null);

  const load = useCallback(async () => {
    // Each list is asked for only when this person may read it.
    const get = <T,>(needs: ConsolePermission[], path: string, empty: T) => (consoleAllows(have, needs) ? platformApi<T>(path) : Promise.resolve(empty));
    try {
      const [t, m, p] = await Promise.all([
        get<Tenant[] | null>(['customers.view', 'offers.view'], '/platform/v1/tenants', null),
        get<Metrics | null>(['dashboard.view'], '/platform/v1/metrics', null),
        get<Plan[]>(['pricing.view', 'customers.view', 'licences.view', 'settings.view'], '/platform/v1/plans', []),
      ]);
      setTenants(t);
      setMetrics(m);
      setPlans(p);
      setError('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return router.replace(consolePath('/login'));
      setError(e instanceof Error ? e.message : 'Failed');
    }
  }, [router, have]);
  useEffect(() => { load(); }, [load]);
  /** After a change: the lists, and the numbers on the Dashboard and in the menu. */
  const refresh = useCallback(() => { load(); qc.invalidateQueries({ queryKey: platformKey(DASHBOARD_PATH) }); }, [load, qc]);

  const setStatus = async (t: Tenant, status: 'active' | 'suspended') => {
    if (status === 'suspended' && !await askConfirm(`Suspend ${t.name}? Their users will be locked out until you reactivate.`)) return;
    try { await platformApi(`/platform/v1/tenants/${t.id}/status`, { method: 'PATCH', body: { status } }); refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
  };
  const shell = { name: me.name, roleName: me.roleName, orgs: consoleAllows(have, 'customers.view') ? tenants ?? [] : [], counts: dash ? { orders: dash.pending.count, licences: followUps(dash), usage: dash.videoFull } : {}, onSignOut };
  if (!route) {
    return (
      <ConsoleShell route={asked} {...shell}>
        <PageHeader title={have.length ? 'This page is closed for you' : 'Nothing is open for you yet'} note={`Your role is ${me.roleName}. Ask the owner of this console if you need more.`} />
      </ConsoleShell>
    );
  }
  const { page, id } = route;
  const tab = route.tab ?? '';
  const def = PAGES[page];
  const customer = page === 'organizations' && id;
  return (
    <ConsoleShell route={route} {...shell}>
      {!customer && <PageHeader title={def.title} note={def.note} actions={(page === 'organizations' || page === 'dashboard') && have.includes('customers.manage') && have.includes('licences.manage') && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" className="ic" />Onboard company</button>} />}
      {error && <div className="error" role="alert">{error}</div>}
      {def.tabs && page !== 'settings' && <LinkTabs label={def.title} tabs={openTabs(page, have)} active={tab} href={(t) => pageHref(page, t)} />}
      {page === 'dashboard' && <Dashboard />}
      {page === 'visitors' && <WebsiteStats />}
      {page === 'leads' && (tab === 'crm' ? <Editable need="settings.manage"><SalesInbox /></Editable> : <SalesLeads />)}
      {page === 'orders' && <Orders onChanged={refresh} />}
      {page === 'invoices' && <Invoices />}
      {page === 'offers' && <Offers tenants={tenants ?? []} />}
      {page === 'partners' && <Editable need="partners.manage"><SetupPartners tab={tab} /></Editable>}
      {page === 'licences' && <Licences />}
      {page === 'usage' && <Editable need="usage.manage"><Usage tab={tab} onChanged={refresh} /></Editable>}
      {page === 'pricing' && <Editable need="pricing.manage"><Pricing tab={tab} onChanged={refresh} /></Editable>}
      {page === 'apps' && <AppReviews />}
      {page === 'features' && <Editable need="website.manage"><WebsiteFeatures /></Editable>}
      {page === 'domains' && <Editable need="domains.manage"><CustomerDomains /></Editable>}
      {page === 'selfhost' && <Editable need="selfhost.manage"><SelfHosted /></Editable>}
      {page === 'security' && <Security tab={tab} />}
      {page === 'team' && <Team tab={tab} />}
      {page === 'settings' && <SettingsPage tab={tab} plans={plans} />}
      {page === 'profile' && <OwnerProfile tab={tab} onName={onName} />}
      {page === 'organizations' && !id && <Organizations tenants={tenants} metrics={metrics} failed={!!error} onEdit={setEditing} />}
      {customer && <CustomerProfile key={`${id}:${version}`} id={id} tab={tab} tenant={tenants?.find((t) => t.id === id)} onSaved={refresh} onSubscription={setEditing} onStatus={setStatus} />}
      {editing && <SubscriptionDialog t={editing} plans={plans} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setVersion((v) => v + 1); refresh(); }} />}
      {adding && <Onboard plans={plans} onClose={() => setAdding(false)} onDone={() => { setAdding(false); refresh(); }} />}
    </ConsoleShell>
  );
}
