'use client';

import { useCallback, useEffect, useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { askText } from '@ubos/ui/Dialogs';
import { Badge, Button, Card, DataTable, Message, Stat, StatRow } from '@ubos/ui/kit';
import { customerHref, pageHref } from '../lib/nav';
import { istDateTime } from '../lib/owner';
import { CHECK_STATE, SECURITY_PATH, checkSummary, weakSpots, type OrgSecurity, type SecurityOverview } from '../lib/security';
import { useCan } from './Access';

/** The owner's Security page: this server's protection, what was blocked this week, and each organization's weak spots. */
export function Security({ tab }: { tab: string }) {
  const canSignOut = useCan('security.manage');
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Failed' });
  const load = useCallback((fresh = false) => platformApi<SecurityOverview>(`${SECURITY_PATH}${fresh ? '?fresh=1' : ''}`).then(setData).catch(fail), []);
  useEffect(() => { load(); }, [load]);

  const again = async () => { setBusy(true); setMsg(null); await load(true); setBusy(false); };
  const signOut = async (o: OrgSecurity) => {
    const reason = await askText(`Sign out everyone in ${o.name}? Every browser, phone app and AI connection must sign in again. Write the reason (it is kept in their audit log):`);
    if (!reason) return;
    setMsg(null);
    try {
      const r = await platformApi<{ sessions: number; phones: number; connections: number }>(`${SECURITY_PATH}/organizations/${o.id}/sign-out`, { method: 'POST', body: { reason } });
      setMsg({ kind: 'notice', text: `${o.name}: ${r.sessions} sign-ins, ${r.phones} phones and ${r.connections} AI connections ended.` });
      await load();
    } catch (e) { fail(e); }
  };

  return (
    <>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {tab === 'server' && (
        <>
          <StatRow>
            <Stat label="Wrong sign-ins" value={data?.week.wrongSignIns ?? '…'} note="last 7 days" />
            <Stat label="Accounts locked" value={data?.week.locked ?? '…'} note="after too many wrong tries" />
            <Stat label="Networks refused" value={data?.week.blockedNetworks ?? '…'} note="not on the allowed list" />
            <Stat label="Copied sign-ins blocked" value={data?.week.copiedSignIns ?? '…'} note="last 7 days" />
          </StatRow>
          <Card title={data ? checkSummary(data.checks) : 'Checking…'} actions={<Button size="sm" variant="outline" disabled={busy} onClick={again}>{busy ? 'Checking…' : 'Check again'}</Button>}>
            <DataTable rows={data?.checks} rowKey={(c) => c.key} columns={[
              { key: 'state', label: 'Status', render: (c) => <Badge tone={CHECK_STATE[c.state].tone}>{CHECK_STATE[c.state].label}</Badge> },
              { key: 'what', label: 'Protection', render: (c) => <><b>{c.title}</b><div className="small muted">{c.detail}{c.key === 'console_2fa' && c.state === 'todo' && <> <a href={pageHref('profile', 'security')}>Turn it on</a></>}</div></> },
            ]} />
          </Card>
        </>
      )}
      {tab === 'organizations' && (
        <Card title="Organizations">
          <DataTable rows={data?.organizations} rowKey={(o) => o.id} empty="No organizations yet." columns={[
            { key: 'org', label: 'Organization', render: (o) => <><a className="font-semibold" href={customerHref(o.id)}>{o.name}</a><div className="small muted">{o.slug}</div></> },
            { key: '2fa', label: 'Two-factor', render: (o) => <>{o.with2fa} of {o.users}<div className="small muted">{o.requires2fa ? 'required for some roles' : 'not required'}</div></> },
            { key: 'access', label: 'Ways in', render: (o) => <>{o.phones} {o.phones === 1 ? 'phone' : 'phones'}, {o.apiKeys} API {o.apiKeys === 1 ? 'key' : 'keys'}<div className="small muted">{o.limitsNetworks ? 'allowed networks only' : 'any network'}</div></> },
            { key: 'blocked', label: 'Blocked, 7 days', align: 'right', render: (o) => o.blocked },
            { key: 'weak', label: 'Needs a look', render: (o) => { const w = weakSpots(o); return w.length ? w.map((x) => <div key={x} className="small">{x}</div>) : <Badge tone="ok">Good</Badge>; } },
            { key: 'do', label: '', align: 'right', render: (o) => canSignOut && <Button size="sm" variant="outline" onClick={() => signOut(o)}>Sign out everyone</Button> },
          ]} />
        </Card>
      )}
      {tab === 'events' && (
        <Card title="Last 7 days">
          <DataTable rows={data?.events} rowKey={(e) => e.id} empty="Nothing was blocked or changed this week." columns={[
            { key: 'at', label: 'When', render: (e) => istDateTime(e.at) },
            { key: 'what', label: 'What happened', render: (e) => e.what },
            { key: 'where', label: 'Where', render: (e) => e.where },
            { key: 'ip', label: 'Network address', render: (e) => <span className="break-all">{e.ip ?? '—'}</span> },
          ]} />
        </Card>
      )}
    </>
  );
}
