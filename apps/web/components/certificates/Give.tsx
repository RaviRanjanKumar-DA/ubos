'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useApi, useQueryClient } from '@/lib/query';
import { Badge, Button, Card, Empty, Field, Input, Message, Select } from '@/components/ui';
import type { Design } from './Designs';

export interface Options { designs: Design[]; events: { id: string; title: string; startsAt: string }[]; courses: { id: string; name: string }[]; hasLogo: boolean; organization: string }
interface Person { id: string; name: string; email: string | null; ready: boolean; note: string; done?: number; of?: number; certificate: string | null }
type From = 'event' | 'course' | 'hand';
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Gives certificates: to the people of an event or course (those who came or finished are ticked), or to one person by hand. */
export function Give({ opts }: { opts: Options }) {
  const [from, setFrom] = useState<From>(opts.events.length ? 'event' : opts.courses.length ? 'course' : 'hand');
  const [source, setSource] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [f, setF] = useState({ designId: opts.designs[0]?.id ?? '', issuedOn: today(), email: true, course: '', name: '', mail: '' });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string; url?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const path = from !== 'hand' && source ? `/api/v1/certificates/people?${from === 'event' ? 'eventId' : 'packageId'}=${source}` : null;
  const { data: people, error, refetch } = useApi<Person[]>(path);
  useEffect(() => { setPicked((people ?? []).filter((p) => p.ready && !p.certificate).map((p) => p.id)); }, [people]);
  if (!opts.designs.length) return <Card><Empty>{t('Make a design first. Then give certificates with it.')}</Empty></Card>;
  const free = (people ?? []).filter((p) => !p.certificate);
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  const give = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const who = from === 'hand' ? { person: { name: f.name, email: f.mail || null } } : { [from === 'event' ? 'eventId' : 'packageId']: source, people: picked.slice(0, 500) };
    try {
      const r = await api<{ given: number; already: number; emails: number; url: string | null }>('/api/v1/certificates/give', { method: 'POST', body: { designId: f.designId, issuedOn: f.issuedOn, email: f.email, ...(f.course.trim() ? { course: f.course.trim() } : {}), ...who } });
      setMsg({ kind: 'notice', url: r.url, text: `${t('{n} certificates given.', { n: r.given })}${r.emails ? ` ${t('{n} emails go out in the next few minutes.', { n: r.emails })}` : ''}` });
      if (from === 'hand') setF({ ...f, name: '', mail: '' }); else await refetch();
      await qc.invalidateQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === 'string' && k.startsWith('/api/v1/certificates?')) });
    } catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : t('Could not save') }); }
    setBusy(false);
  };

  return (
    <Card>
      <form className="flex flex-col gap-4" onSubmit={give}>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label={t('Give to')}><Select value={from} options={[['event', t('People of an event')], ['course', t('Students of a course')], ['hand', t('One person')]]} onChange={(e) => { setFrom(e.target.value as From); setSource(''); setPicked([]); setMsg(null); }} /></Field>
          {from === 'event' && <Field label={t('Event')}><Select required value={source} options={[['', t('Choose…')], ...opts.events.map((x) => [x.id, `${x.title} · ${day(x.startsAt)}`] as [string, string])]} onChange={(e) => setSource(e.target.value)} /></Field>}
          {from === 'course' && <Field label={t('Course')}><Select required value={source} options={[['', t('Choose…')], ...opts.courses.map((x) => [x.id, x.name] as [string, string])]} onChange={(e) => setSource(e.target.value)} /></Field>}
          {from === 'hand' && <><Field label={t('Name on the certificate')}><Input required minLength={2} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label={t('Email (optional)')}><Input type="email" maxLength={160} value={f.mail} onChange={(e) => setF({ ...f, mail: e.target.value })} /></Field></>}
          <Field label={from === 'hand' ? t('Course or event') : t('Course name to print (optional)')}><Input required={from === 'hand'} minLength={2} maxLength={160} value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })} /></Field>
          <Field label={t('Design')}><Select value={f.designId} options={opts.designs.map((d) => [d.id, d.name])} onChange={(e) => setF({ ...f, designId: e.target.value })} /></Field>
          <Field label={t('Date on it')}><Input type="date" required value={f.issuedOn} onChange={(e) => setF({ ...f, issuedOn: e.target.value })} /></Field>
        </div>
        {path && <Message kind="error">{error?.message}</Message>}
        {path && people && !people.length && <Empty>{t('Nobody is on this list yet.')}</Empty>}
        {path && !!people?.length && (
          <div>
            <div className="flex flex-wrap items-center gap-2 pb-2 text-sm"><b>{t('{n} chosen', { n: picked.length })}</b><Button size="sm" variant="ghost" onClick={() => setPicked(free.filter((p) => p.ready).map((p) => p.id))}>{from === 'event' ? t('All who came') : t('All who finished')}</Button><Button size="sm" variant="ghost" onClick={() => setPicked(free.map((p) => p.id))}>{t('Everyone')}</Button><Button size="sm" variant="ghost" onClick={() => setPicked([])}>{t('Nobody')}</Button></div>
            <ul className="m-0 max-h-96 list-none divide-y divide-border overflow-y-auto p-0">
              {people.map((p) => (
                <li key={p.id} className="py-2"><label className="flex items-center gap-3 text-sm">
                  <input type="checkbox" disabled={!!p.certificate} checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                  <span className="min-w-0 flex-1"><b>{p.name}</b><span className="block text-xs text-muted-foreground">{t(p.note, { done: p.done ?? 0, of: p.of ?? 0 })}{!p.email && ` · ${t('no email')}`}</span></span>
                  {p.certificate && <Badge tone="ok">{p.certificate}</Badge>}
                </label></li>
              ))}
            </ul>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.email} onChange={(e) => setF({ ...f, email: e.target.checked })} />{t('Email the certificate to them')}</label>
        <Message kind={msg?.kind}>{msg && <>{msg.text} {msg.url && <a href={msg.url} target="_blank" rel="noreferrer">{t('Open it')}</a>}</>}</Message>
        <div><Button type="submit" disabled={busy || (from !== 'hand' && !picked.length)}>{busy ? t('Saving…') : t('Give certificates')}</Button></div>
      </form>
    </Card>
  );
}
