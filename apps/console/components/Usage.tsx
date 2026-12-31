'use client';

import { useState } from 'react';
import { EVERYDAY_USES, NEARLY_FULL_PCT, NEWER_USES, USES, sizeText } from '@ubos/shared';
import { platformApi } from '@ubos/ui/api';
import { Badge, Button, Card, DataTable, Field, Input, Message, Stat } from '@ubos/ui/kit';
import { usePlatform } from '@ubos/ui/query';
import { PAGES, customerHref, pageHref } from '../lib/nav';
import { LinkTabs, TabPanels } from './layout';
import { byRoom, readGb, totals, USAGE_PATH, type UsageData, type UsageRow } from '../lib/usage';

const Space = ({ bytes, gb, pct }: { bytes: number; gb: number | null; pct: number | null }) => (
  <>{sizeText(bytes)}{gb !== null && <> of {gb} GB <Badge tone={(pct ?? 0) >= 100 ? 'bad' : (pct ?? 0) >= NEARLY_FULL_PCT ? 'warn' : 'ok'}>{pct}%</Badge></>}</>
);
const Room = ({ r }: { r: UsageRow }) => <Space bytes={r.videoBytes} gb={r.limitGb} pct={r.usedPct} />;
const FileRoom = ({ r }: { r: UsageRow }) => <Space bytes={r.filesBytes} gb={r.filesLimitGb} pct={r.filesPct} />;

/** A number of GB to save; empty means what `empty` says. */
function LimitForm({ label, hint, value, path, field = 'videoLimitGb', onSaved }: { label: string; hint: string; value: number | null; path: string; field?: 'videoLimitGb' | 'filesLimitGb'; onSaved: () => void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const gb = readGb(text);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await platformApi(path, { method: 'PUT', body: { [field]: gb } }); setMsg({ kind: 'notice', text: 'Saved.' }); onSaved(); } catch (x) { setMsg({ kind: 'error', text: (x as Error).message }); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="max-w-md">
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="flex items-start gap-2">
        <Field label={label} hint={hint} className="flex-1"><Input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Button type="submit" className="mt-6" disabled={busy || gb === undefined || gb === value}>Save</Button>
      </div>
    </form>
  );
}

/** Every organization: what it uses and how much room its videos and files take (8.19). */
export function Usage({ tab, onChanged }: { tab: string | null; onChanged: () => void }) {
  const { data, error, refetch } = usePlatform<UsageData>(USAGE_PATH);
  if (!data) return error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  const all = data.rows.reduce((n, r) => n + r.videoBytes + r.archivedBytes, 0), failed = data.rows.filter((r) => r.failedRecordings);
  const name = { key: 'n', label: 'Organization', render: (r: UsageRow) => <a href={customerHref(r.tenantId, 'usage')}>{r.name}</a> };
  const uses = (r: UsageRow) => { const u = USES.filter((x) => r.uses[x.key]); return u.length ? <span className="small">{u.map((x) => `${x.label}: ${r.uses[x.key].toLocaleString('en-IN')}`).join(' · ')}</span> : <span className="small muted">Nothing yet</span>; };
  const active = tab ?? 'features';
  return (
    <>
      <LinkTabs label="Usage and space" tabs={PAGES.usage.tabs!} active={active} href={(t) => pageHref('usage', t)} />
      <TabPanels active={active} panels={{
        features: () => (
          <div className="flex flex-col gap-4">
            <div className="grid items-start gap-4 xl:grid-cols-2">
              {([['Everyday work', EVERYDAY_USES], ['Newer features', NEWER_USES]] as const).map(([title, lines]) => (
                <Card key={title} title={title}>
                  <DataTable rows={totals(data.rows, lines)} rowKey={(x) => x.key} columns={[
                    { key: 'f', label: 'Feature', render: (x) => x.label },
                    { key: 'o', label: 'Organizations', align: 'right', render: (x) => x.orgs },
                    { key: 'n', label: 'In total', align: 'right', render: (x) => x.all.toLocaleString('en-IN') },
                  ]} />
                </Card>
              ))}
            </div>
            <Card title="Organizations">
              <DataTable rows={data.rows} rowKey={(r) => r.tenantId} empty="No organization yet." columns={[name, { key: 'u', label: 'Uses', render: uses }]} />
            </Card>
          </div>
        ),
        space: () => (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
              <Stat label="Class videos on the server" value={sizeText(all)} note={`${sizeText(data.rows.reduce((n, r) => n + r.archivedBytes, 0))} of it archived`} />
              <Stat label="Shared files on the server" value={sizeText(data.rows.reduce((n, r) => n + r.filesBytes, 0))} note="with older versions and the bin" />
              <Stat label="Free on the server" value={data.freeBytes === null ? '—' : sizeText(data.freeBytes)} note="as the hosting reports it" />
              <Stat label="Nearly full" value={data.rows.filter((r) => Math.max(r.usedPct ?? 0, r.filesPct ?? 0) >= NEARLY_FULL_PCT).length} note={`organizations above ${NEARLY_FULL_PCT}%`} />
              <Stat label="Recordings not copied" value={failed.reduce((n, r) => n + r.failedRecordings, 0)} note={failed.length ? failed.slice(0, 3).map((r) => r.name).join(', ') : 'none waiting'} />
            </div>
            <Card title="Standard video space">
              <LimitForm key={data.standardGb} label="GB for each organization" hint="Empty = no limit. Videos already uploaded always stay and play; only new ones stop when it is full. Set a different number for one organization on its own page." value={data.standardGb} path="/platform/v1/usage/video-limit" onSaved={() => { refetch(); onChanged(); }} />
            </Card>
            <Card title="Standard space for shared files">
              <LimitForm key={data.filesStandardGb} label="GB for each organization" hint="Empty = no limit. Counts every kept version and the bin. Files already there always stay; only new ones stop when it is full." value={data.filesStandardGb} path="/platform/v1/usage/files-limit" field="filesLimitGb" onSaved={() => { refetch(); onChanged(); }} />
            </Card>
            <Card title="Organizations">
              <DataTable rows={byRoom(data.rows)} rowKey={(r) => r.tenantId} empty="No organization yet." columns={[name, { key: 'v', label: 'Video space', render: (r) => <Room r={r} /> }, { key: 'f', label: 'Shared files', render: (r) => <FileRoom r={r} /> }]} />
            </Card>
          </div>
        ),
      }} />
    </>
  );
}

/** The same for one organization, on its page, with its own limit. */
export function TenantUsage({ tenantId, onChanged }: { tenantId: string; onChanged: () => void }) {
  const { data, error, refetch } = usePlatform<UsageData>(USAGE_PATH);
  const r = data?.rows.find((x) => x.tenantId === tenantId);
  if (!data || !r) return error || data ? <Message kind="error">{error?.message ?? 'Not found'}</Message> : <p className="muted">Loading…</p>;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card title="Video space">
        <p className="mt-0 mb-4"><Room r={r} />{r.archivedBytes > 0 && <span className="small muted block">and {sizeText(r.archivedBytes)} of archived videos, which do not count</span>}{r.failedRecordings > 0 && <span className="small block text-bad">{r.failedRecordings} Zoom recordings could not be copied</span>}</p>
        <LimitForm key={r.ownGb} label="GB for this organization" hint={`Empty = the standard (${data.standardGb === null ? 'no limit' : `${data.standardGb} GB`}). 0 = no limit for them.`} value={r.ownGb} path={`/platform/v1/tenants/${tenantId}/video-limit`} onSaved={() => { refetch(); onChanged(); }} />
      </Card>
      <Card title="Space for shared files">
        <p className="mt-0 mb-4"><FileRoom r={r} /></p>
        <LimitForm key={r.filesOwnGb} label="GB for this organization" hint={`Empty = the standard (${data.filesStandardGb === null ? 'no limit' : `${data.filesStandardGb} GB`}). 0 = no limit for them.`} value={r.filesOwnGb} path={`/platform/v1/tenants/${tenantId}/files-limit`} field="filesLimitGb" onSaved={() => { refetch(); onChanged(); }} />
      </Card>
      <Card title="What they use">
        <table className="table"><tbody>{USES.map((x) => <tr key={x.key}><td>{x.label}</td><td className="text-right tabular-nums">{r.uses[x.key].toLocaleString('en-IN')}</td></tr>)}</tbody></table>
        <p className="small muted mb-0">Switch single features on or off for them under <a href={customerHref(tenantId, 'modules')}>Modules</a>.</p>
      </Card>
    </div>
  );
}
