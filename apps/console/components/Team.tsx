'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { CONSOLE_AREAS, accessSummary, isConsolePermission } from '@ubos/shared';
import { ApiError, platformApi } from '@ubos/ui/api';
import { askConfirm } from '@ubos/ui/Dialogs';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select } from '@ubos/ui/kit';
import { usePlatform } from '@ubos/ui/query';
import { istDateTime } from '../lib/owner';
import { STAFF_PATH, actionText, levelOf, personState, withLevel, type Activity, type Level, type Person, type Staff, type StaffRole } from '../lib/staff';
import { useAccess, useCan } from './Access';
import { Modal } from './layout';

type Msg = { kind: 'error' | 'notice'; text: string } | null;
const errText = (x: unknown) => {
  const fields = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fields ? Object.values(fields).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed';
};

/** Team & roles: the people of this console, what each role opens, and what everyone did. */
export function Team({ tab }: { tab: string }) {
  const { data, error, refetch } = usePlatform<Staff>(STAFF_PATH);
  if (error) return <Message kind="error">{error.message}</Message>;
  if (tab === 'activity') return <ActivityList people={data?.people ?? []} />;
  if (!data) return <p className="muted">Loading…</p>;
  return tab === 'roles' ? <Roles roles={data.roles} onChanged={refetch} /> : <People staff={data} onChanged={refetch} />;
}

/** The form's last line: your own password, so a browser left open cannot hand out access. */
function Confirm({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <Field label="Your own password" hint="Asked every time someone gets or loses access."><Input type="password" autoComplete="current-password" required value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
}

/** Runs a save and shows what went wrong inside the open window. */
function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setError(''); try { await fn(); } catch (x) { setError(errText(x)); } finally { setBusy(false); } };
  return { busy, error, run };
}

// ── People ──

type Open = { kind: 'edit'; person: Person | null } | { kind: 'reset'; person: Person } | { kind: 'password'; name: string; email: string; password: string; days: number } | null;

function People({ staff, onChanged }: { staff: Staff; onChanged: () => void }) {
  const canChange = useCan('staff.manage');
  const [open, setOpen] = useState<Open>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const act = async (path: string, body: unknown, text: string) => {
    setMsg(null);
    try { await platformApi(`${STAFF_PATH}/${path}`, { method: 'POST', body }); setMsg({ kind: 'notice', text }); onChanged(); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const off = async (p: Person) => { if (await askConfirm(`Switch off ${p.name}? They are signed out everywhere at once and cannot sign in. What they did stays in the list.`, 'Switch off')) act(`${p.id}/active`, { isActive: false }, `${p.name} is switched off.`); };
  return (
    <>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <Card title={`${staff.people.filter((p) => p.isActive).length} can sign in`} actions={canChange && <Button size="sm" onClick={() => setOpen({ kind: 'edit', person: null })}>Add a person</Button>}>
        <DataTable rows={staff.people} rowKey={(p) => p.id} columns={[
          { key: 'who', label: 'Person', render: (p) => <><b>{p.name}</b> {p.isMe && <Badge tone="grey">You</Badge>}<div className="small muted min-w-40 break-words">{p.email}</div></> },
          { key: 'role', label: 'Role', render: (p) => p.roleName },
          { key: 'state', label: 'State', render: (p) => { const s = personState(p); return <Badge tone={s.tone}>{s.label}</Badge>; } },
          { key: '2fa', label: 'Two-factor', render: (p) => (p.totpEnabled ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Off</Badge>) },
          { key: 'seen', label: 'Last seen', render: (p) => <span className="small muted">{p.lastSeenAt ? istDateTime(p.lastSeenAt) : 'never'}</span> },
          { key: 'do', label: '', align: 'right', render: (p) => canChange && p.canChange && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'edit', person: p })}>Change</Button>
              {p.isActive && <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: 'reset', person: p })}>New password</Button>}
              {p.isActive && p.lastSeenAt && <Button size="sm" variant="ghost" onClick={() => act(`${p.id}/sign-out`, undefined, `${p.name} was signed out everywhere.`)}>Sign out</Button>}
              {p.isActive ? <Button size="sm" variant="ghost" onClick={() => off(p)}>Switch off</Button> : <Button size="sm" variant="ghost" onClick={() => act(`${p.id}/active`, { isActive: true }, `${p.name} can sign in again.`)}>Switch on</Button>}
            </div>
          ) },
        ]} />
      </Card>
      {open?.kind === 'edit' && <PersonForm person={open.person} roles={staff.roles} onClose={() => setOpen(null)} onDone={(made) => { onChanged(); if (made) setOpen({ kind: 'password', ...made }); else { setOpen(null); setMsg({ kind: 'notice', text: 'Saved. It counts from their next click.' }); } }} />}
      {open?.kind === 'reset' && <ResetForm person={open.person} onClose={() => setOpen(null)} onDone={(r) => { onChanged(); setOpen({ kind: 'password', name: open.person.name, email: open.person.email, ...r }); }} />}
      {open?.kind === 'password' && <FirstPassword {...open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PersonForm({ person, roles, onClose, onDone }: { person: Person | null; roles: StaffRole[]; onClose: () => void; onDone: (made: { name: string; email: string; password: string; days: number } | null) => void }) {
  const mayGive = roles.filter((r) => r.canGive || r.id === person?.role);
  const [f, setF] = useState({ name: person?.name ?? '', email: person?.email ?? '', role: person?.role ?? '', twoFactorRequired: person?.twoFactorRequired ?? true, currentPassword: '' });
  const { busy, error, run } = useSave();
  const role = roles.find((r) => r.id === f.role);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const { email, ...rest } = f;
    run(async () => {
      if (person) { await platformApi(`${STAFF_PATH}/${person.id}`, { method: 'PATCH', body: rest }); return onDone(null); }
      const r = await platformApi<{ password: string; days: number }>(STAFF_PATH, { method: 'POST', body: f });
      onDone({ name: f.name, email, ...r });
    });
  };
  return (
    <Modal title={person ? `Change ${person.name}` : 'Add a person'} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label="Name"><Input required minLength={2} maxLength={80} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {!person && <Field label="Email" hint="They sign in with this. It gets a mail that they were added, without the password."><Input type="email" required maxLength={160} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>}
        <Field label="Role" hint={role ? `${role.note ? `${role.note}. ` : ''}${accessSummary(role.permissions)}.` : 'Decides what they see and change. Make your own under Roles.'}>
          <Select required value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} options={[['', 'Choose a role'], ...mayGive.map((r): [string, string] => [r.id, r.name])]} />
        </Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.twoFactorRequired} onChange={(e) => setF({ ...f, twoFactorRequired: e.target.checked })} /><span>Two-factor sign-in is a must<span className="small muted block">A code from their phone at every sign-in. Nothing opens until they set it up. Recommended.</span></span></label>
        <Confirm value={f.currentPassword} onChange={(v) => setF({ ...f, currentPassword: v })} />
        <Message kind="error">{error}</Message>
        <Buttons busy={busy} label={person ? 'Save' : 'Add'} onClose={onClose} />
      </form>
    </Modal>
  );
}

function ResetForm({ person, onClose, onDone }: { person: Person; onClose: () => void; onDone: (r: { password: string; days: number }) => void }) {
  const [f, setF] = useState({ twoFactor: false, currentPassword: '' });
  const { busy, error, run } = useSave();
  return (
    <Modal title={`New password for ${person.name}`} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); run(async () => onDone(await platformApi(`${STAFF_PATH}/${person.id}/reset`, { method: 'POST', body: f }))); }}>
        <p className="m-0">Their old password stops working and they are signed out everywhere. You get a new first password to give them.</p>
        {person.totpEnabled && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.twoFactor} onChange={(e) => setF({ ...f, twoFactor: e.target.checked })} /><span>They lost their phone: clear two-factor too</span></label>}
        <Confirm value={f.currentPassword} onChange={(v) => setF({ ...f, currentPassword: v })} />
        <Message kind="error">{error}</Message>
        <Buttons busy={busy} label="Make a new password" onClose={onClose} />
      </form>
    </Modal>
  );
}

function FirstPassword({ name, email, password, days, onClose }: { name: string; email: string; password: string; days: number; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title={`First password for ${name}`} onClose={onClose}>
      <p className="mt-0">Give this to {name} yourself, by phone or in person. It is shown only now, works for {days} days, and they choose their own at the first sign-in.</p>
      <div className="flex flex-wrap items-center gap-3 rounded-md bg-brand-50 px-3 py-3"><code className="text-lg">{password}</code><Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</Button></div>
      <p className="small muted">Sign-in email: <span className="break-all">{email}</span></p>
      <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
    </Modal>
  );
}

const Buttons = ({ busy, label, onClose }: { busy: boolean; label: string; onClose: () => void }) => (
  <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving…' : label}</Button></div>
);

// ── Roles ──

function Roles({ roles, onChanged }: { roles: StaffRole[]; onChanged: () => void }) {
  const canChange = useCan('staff.manage');
  const [edit, setEdit] = useState<{ role: StaffRole | null; from: StaffRole | null } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const remove = async (r: StaffRole) => {
    if (!await askConfirm(`Delete the role ${r.name}?`, 'Delete')) return;
    try { await platformApi(`${STAFF_PATH}/roles/${r.id}`, { method: 'DELETE' }); setMsg({ kind: 'notice', text: `${r.name} deleted.` }); onChanged(); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const list = (title: string, rows: StaffRole[], actions?: ReactNode) => (
    <Card title={title} actions={actions}>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="None yet. Copy a ready-made role or start from an empty one." columns={[
        { key: 'name', label: 'Role', render: (r) => <><b>{r.name}</b>{r.note && <div className="small muted">{r.note}</div>}</> },
        { key: 'may', label: 'Opens', render: (r) => accessSummary(r.permissions) },
        { key: 'n', label: 'People', align: 'right', render: (r) => r.people },
        { key: 'do', label: '', align: 'right', render: (r) => (
          <div className="flex flex-wrap justify-end gap-2">
            {(r.ready || !canChange || !r.canChange) && <Button size="sm" variant="ghost" onClick={() => setEdit({ role: r, from: null })}>See</Button>}
            {!r.ready && canChange && r.canChange && <Button size="sm" variant="outline" onClick={() => setEdit({ role: r, from: null })}>Change</Button>}
            {canChange && r.canGive && <Button size="sm" variant="ghost" onClick={() => setEdit({ role: null, from: r })}>Copy</Button>}
            {!r.ready && canChange && r.canChange && !r.people && <Button size="sm" variant="ghost" onClick={() => remove(r)}>Delete</Button>}
          </div>
        ) },
      ]} />
    </Card>
  );
  return (
    <div className="flex flex-col gap-4">
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {list('Your own roles', roles.filter((r) => !r.ready), canChange && <Button size="sm" onClick={() => setEdit({ role: null, from: null })}>Make a role</Button>)}
      {list('Ready-made roles', roles.filter((r) => r.ready))}
      {edit && <RoleForm {...edit} locked={!canChange || (!!edit.role && !edit.role.canChange)} onClose={() => setEdit(null)} onDone={() => { setEdit(null); setMsg({ kind: 'notice', text: 'Saved. People with this role get it from their next click.' }); onChanged(); }} />}
    </div>
  );
}

const LEVELS: [Level, string][] = [['none', 'Closed'], ['view', 'Can see'], ['manage', 'Can change']];

function RoleForm({ role, from, locked, onClose, onDone }: { role: StaffRole | null; from: StaffRole | null; locked: boolean; onClose: () => void; onDone: () => void }) {
  const mine = useAccess();
  const base = role ?? from;
  const [f, setF] = useState({ name: role?.name ?? (from ? `${from.name} (copy)` : ''), note: role?.note ?? '', permissions: [...(base?.permissions ?? [])], currentPassword: '' });
  const { busy, error, run } = useSave();
  const groups = [...new Set(CONSOLE_AREAS.map((a) => a.group))];
  const save = (e: FormEvent) => { e.preventDefault(); run(async () => { await platformApi(`${STAFF_PATH}/roles${role ? `/${role.id}` : ''}`, { method: role ? 'PUT' : 'POST', body: f }); onDone(); }); };
  return (
    <Modal wide title={locked ? base!.name : role ? `Change ${role.name}` : 'Make a role'} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-4">
        {!locked && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Name of the role"><Input required minLength={2} maxLength={60} autoFocus placeholder="Renewal caller" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="What it is for (optional)"><Input maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          </div>
        )}
        {groups.map((g) => (
          <fieldset key={g} className="m-0 min-w-0 border-0 p-0" disabled={locked}>
            <legend className="mb-1 p-0 text-sm font-semibold">{g}</legend>
            {CONSOLE_AREAS.filter((a) => a.group === g).map((a) => {
              const level = levelOf(f.permissions, a.key), manage = 'manage' in a ? a.manage : null;
              return (
                <div key={a.key} className="grid gap-x-4 gap-y-2 border-0 border-t border-solid border-line py-2.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                  <div className="min-w-0 text-sm"><b>{a.label}</b><div className="small muted">{a.note}.{manage && <span className="block">Can change: {manage.charAt(0).toLowerCase()}{manage.slice(1)}.</span>}</div></div>
                  <div role="radiogroup" aria-label={a.label} className="flex gap-1">
                    {LEVELS.filter(([k]) => k !== 'manage' || manage).map(([k, l]) => {
                      const mayGive = k === 'none' || mine.includes(`${a.key}.${k}`) || !isConsolePermission(`${a.key}.${k}`);
                      return (
                        <label key={k} title={mayGive ? undefined : 'You do not have this yourself'} className={`inline-flex min-h-9 items-center whitespace-nowrap rounded-md border border-solid px-2.5 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${level === k ? 'border-brand bg-brand-50 font-semibold text-brand' : 'border-line text-muted'} ${locked || !mayGive ? 'cursor-default' : 'cursor-pointer'} ${mayGive ? '' : 'opacity-50'}`}>
                          <input type="radio" className="sr-only" name={`area-${a.key}`} checked={level === k} disabled={!mayGive} onChange={() => setF({ ...f, permissions: withLevel(f.permissions, a.key, k) })} />{l}
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </fieldset>
        ))}
        {locked ? <div className="flex justify-end"><Button onClick={onClose}>Close</Button></div> : (
          <>
            <Confirm value={f.currentPassword} onChange={(v) => setF({ ...f, currentPassword: v })} />
            <Message kind="error">{error}</Message>
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="small muted">{accessSummary(f.permissions)}</span><Buttons busy={busy || !f.permissions.length} label="Save role" onClose={onClose} /></div>
          </>
        )}
      </form>
    </Modal>
  );
}

// ── Who did what ──

function ActivityList({ people }: { people: Person[] }) {
  const [person, setPerson] = useState('');
  const { data, error } = usePlatform<Activity[]>(`${STAFF_PATH}/activity${person ? `?person=${person}` : ''}`);
  return (
    <Card title="Last 100 actions in 90 days" actions={<Select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)} options={[['', 'Everyone'], ...people.map((p): [string, string] => [p.id, p.name])]} />}>
      <Message kind="error">{error?.message}</Message>
      <DataTable rows={data} rowKey={(a) => a.id} columns={[
        { key: 'at', label: 'When', render: (a) => <span className="whitespace-nowrap">{istDateTime(a.at)}</span> },
        { key: 'who', label: 'Who', render: (a) => a.who },
        { key: 'what', label: 'Did what', render: (a) => <>{actionText(a.action)}{a.about && <span className="muted"> · {a.about}</span>}</> },
        { key: 'ip', label: 'Network', render: (a) => <span className="small muted">{a.ip ?? '—'}</span> },
      ]} />
    </Card>
  );
}
