'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { LANGUAGES, SCREEN_LANGUAGES } from '@ubos/shared';
import type { CurrencyInfo } from '@/lib/money';
import { t } from '@/lib/i18n';
import { BusinessLinesEditor, type EditableLine, type LineRoomInfo } from '@ubos/ui/BusinessLinesEditor';

interface Workspace extends EditableLine {
  template: string | null;
  leadCount: number;
  pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[];
}

export default function WorkspacesPage() {
  const { me, can, version } = useShell();
  const [list, setList] = useState<Workspace[] | null>(null);
  const [room, setRoom] = useState<LineRoomInfo | null>(null);
  const [error, setError] = useState('');

  const load = () => Promise.all([
    api<Workspace[]>('/api/v1/workspaces').then(setList),
    api<LineRoomInfo>('/api/v1/workspaces/room').then(setRoom),
  ]).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only organization admins (org.workspace.manage for the whole organization) can add, rename or archive business lines.
  const canManage = me.permissions['org.workspace.manage'] === 'ORGANIZATION';
  const after = async (p: Promise<unknown>) => { await p; await load(); window.dispatchEvent(new Event('ubos:workspaces-changed')); };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('Business lines')}</h1>
          <div className="muted small">{t('Each business line (for example Course or Software) has its own leads, pipelines and team. Customers are shared across the organization.')}</div>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {list && (
        <div className="card" style={{ marginBottom: 12 }}>
          <b>{canManage ? t('Name your business lines') : t('Your business lines')}</b>
          {canManage && <div className="small muted" style={{ margin: '2px 0 8px' }}>{t('These names show in the business line switcher at the top. Rename them any time; leads and settings stay as they are.')}</div>}
          <BusinessLinesEditor
            t={t}
            lines={list}
            room={room}
            canEdit={canManage}
            onAdd={(name) => after(api('/api/v1/workspaces', { method: 'POST', body: { name }, noWorkspace: true }))}
            onRename={(id, name) => after(api(`/api/v1/workspaces/${id}`, { method: 'PATCH', body: { name }, noWorkspace: true }))}
            onArchive={(id, isArchived) => after(api(`/api/v1/workspaces/${id}`, { method: 'PATCH', body: { isArchived }, noWorkspace: true }))}
            extra={(w) => (!w.isArchived ? <Link className="btn sm outline" href={`/app/workspaces/${w.id}`}>{t('Settings')}</Link> : null)}
          />
        </div>
      )}
      {canManage && <OrgLanguage current={me.tenant.defaultLanguage ?? 'en'} />}
      {canManage && <OrgCurrencies />}
      <div className="grid cols-3">
        {list?.filter((w) => !w.isArchived).map((w) => (
          <div className="card" key={w.id}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>{w.name}</h2>
              <span className="badge grey">{w.leadCount} {t('leads')}</span>
            </div>
            <div className="small muted" style={{ margin: '4px 0 10px' }}>{t('Template')}: {w.template ?? '—'}</div>
            {w.pipelines.map((p) => (
              <div key={p.id} style={{ marginBottom: 8 }}>
                <div className="small" style={{ fontWeight: 600 }}>{p.name} pipeline</div>
                <div className="row" style={{ gap: 4, marginTop: 4 }}>
                  {p.stages.map((s) => <span key={s.id} className="badge grey" style={{ fontWeight: 500 }}>{s.name}</span>)}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      {!can('org.workspace.view') && <div className="empty">{t('You do not have access to business lines.')}</div>}
    </>
  );
}

/** 6.2: the screen language for everyone who has not picked their own (account menu → Language). */
function OrgLanguage({ current }: { current: string }) {
  const [lang, setLang] = useState(current);
  const [msg, setMsg] = useState('');
  const save = async (l: string) => {
    setLang(l);
    try { await api('/api/v1/languages/organization', { method: 'PATCH', body: { defaultLanguage: l } }); window.location.reload(); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return (
    <div className="card row" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
      <label htmlFor="org-lang"><b>Screen language for the organization</b></label>
      <select id="org-lang" className="input" style={{ maxWidth: 220 }} value={lang} onChange={(e) => save(e.target.value)}>
        {SCREEN_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGES[l].name} · {LANGUAGES[l].native}</option>)}
      </select>
      <span className="small muted">Each person can still pick their own in the account menu. More Indian languages come as their translations are ready.</span>
      {msg && <span className="error">{msg}</span>}
    </div>
  );
}

/** 6.5: other currencies for price lists and quotes, and their exchange rates (rupees per one unit). */
function OrgCurrencies() {
  const [c, setC] = useState<CurrencyInfo | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [add, setAdd] = useState('');
  const [rates, setRates] = useState<Record<string, string>>({});
  const load = () => api<CurrencyInfo>('/api/v1/currencies').then(setC).catch(() => setC(null));
  useEffect(() => { load(); }, []);
  if (!c) return null;
  const others = c.enabled.filter((x) => x !== c.base);
  const run = async (fn: () => Promise<unknown>, text: string) => {
    try { await fn(); setMsg({ type: 'notice', text }); load(); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const saveList = (list: string[]) => run(() => api('/api/v1/currencies', { method: 'PUT', body: { currencies: list } }), 'Currencies saved.');
  const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>Currencies for quotes</b>
        {c.feed && others.length > 0 && <button className="btn sm ghost" onClick={() => run(() => api('/api/v1/currencies/rates/fetch', { method: 'POST' }), "Today's rates fetched.")}>Fetch today's rates</button>}
      </div>
      <div className="small muted" style={{ margin: '4px 0 8px' }}>Rupees are always on. Quotes in another currency carry no GST (exports) and are counted in rupees in reports at the rate of the day they were made.</div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {others.length > 0 && (
        <table className="table">
          <thead><tr><th>Currency</th><th>Rate today</th><th>Set a new rate (₹ per 1)</th><th /></tr></thead>
          <tbody>
            {others.map((code) => {
              const info = c.all.find((x) => x.code === code);
              const r = c.rates.find((x) => x.currency === code);
              return (
                <tr key={code}>
                  <td><b>{code}</b> <span className="small muted">{info?.name}</span></td>
                  <td>{r ? <>₹{r.rate} <span className="small muted">· {day(r.effectiveOn)} · {r.source === 'feed' ? 'fetched' : 'typed'}</span></> : <span className="badge warn">No rate yet</span>}</td>
                  <td><div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                    <input className="input" style={{ maxWidth: 120 }} type="number" min={0} step="0.0001" aria-label={`Rate for ${code}`} value={rates[code] ?? ''} onChange={(e) => setRates({ ...rates, [code]: e.target.value })} placeholder="e.g. 83.50" />
                    <button className="btn sm ghost" disabled={!Number(rates[code])} onClick={() => run(() => api('/api/v1/currencies/rates', { method: 'POST', body: { currency: code, rate: Number(rates[code]) } }), `${code} rate saved.`).then(() => setRates({ ...rates, [code]: '' }))}>Save</button>
                  </div></td>
                  <td><button className="btn sm ghost" onClick={() => saveList(others.filter((x) => x !== code))}>Remove</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row" style={{ marginTop: 8, gap: 6 }}>
        <select className="input" style={{ maxWidth: 260 }} aria-label="Add a currency" value={add} onChange={(e) => setAdd(e.target.value)}>
          <option value="">Add a currency…</option>
          {c.all.filter((x) => !c.enabled.includes(x.code)).map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}
        </select>
        <button className="btn sm" disabled={!add} onClick={() => saveList([...others, add]).then(() => setAdd(''))}>Add</button>
      </div>
    </div>
  );
}
