'use client';

import { useState } from 'react';
import { FILES } from '@ubos/shared';
import { ShareJob } from '@/components/recruitment/ShareJob';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { files, FILES_API, type FileSettings, type LinkRow } from '@/lib/files';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';

/** Links to one file for people outside: end date, password, how often it was downloaded. */
export function FileLinks({ id, name, onChange }: { id: string; name: string; onChange: () => void }) {
  const { data: d } = useApi<{ links: LinkRow[]; setting: FileSettings }>(`${FILES_API}/items/${id}/links`);
  const [note, setNote] = useState(''), [days, setDays] = useState(String(FILES.linkDays)), [password, setPassword] = useState(''), [url, setUrl] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  if (!d) return null;
  if (!d.setting.linksOn) return <p className="m-0 text-sm text-muted-foreground">{t('Your administrator has switched off links for people outside')}</p>;
  const lengths = [...new Set([1, 7, 30, 90, 365].filter((n) => n < d.setting.linkMaxDays).concat(d.setting.linkMaxDays))], chosen = lengths.includes(Number(days)) ? days : String(lengths.at(-1));
  const run = async (job: () => Promise<void>) => { setBusy(true); setErr(''); try { await job(); onChange(); } catch (e) { setErr(errorText(e)); } setBusy(false); };
  const make = (e: React.FormEvent) => { e.preventDefault(); void run(async () => { setUrl((await files<{ url: string }>(`/items/${id}/links`, 'POST', { note: note || null, days: Number(chosen), password: password || null })).url); setNote(''); setPassword(''); }); };
  const end = async (l: LinkRow) => { if (await askConfirm(t('Remove this link? Nobody can open the file with it any more.'), t('Remove'))) void run(async () => { await files(`/links/${l.id}`, 'DELETE'); setUrl(''); }); };
  return (
    <div className="flex flex-col gap-3">
      <Message kind="error">{err}</Message>
      {url && <div className="rounded-md border border-border p-3"><p className="mb-2 mt-0 text-sm">{t('Copy the link now. For safety it is shown only this once.')}</p><ShareJob url={url} text={name} /></div>}
      {d.links.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {d.links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0"><b className="break-words">{l.note || t('Link')}</b> {l.locked ? <Badge tone="bad">{t('Locked: too many wrong passwords')}</Badge> : l.password && <Badge tone="ok">{t('With password')}</Badge>}<br /><span className="text-muted-foreground">{t('Works until {date}', { date: istWhen(l.expiresAt) })} · {t('Downloads: {n}', { n: l.downloads })}</span></span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void end(l)}>{t('Remove')}</Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={make} className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field label={t('For whom? (only you see this)')}><Input maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Field label={t('Works for')}><Select value={chosen} onChange={(e) => setDays(e.target.value)} options={lengths.map((n) => [String(n), n === 1 ? t('1 day') : t('{n} days', { n })])} /></Field>
        <Field label={t('Password (if you want)')} hint={t('At least 6 characters. Tell it to the person separately.')}><Input minLength={6} maxLength={72} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <div className="self-center"><Button type="submit" disabled={busy}>{t('Make a link')}</Button></div>
      </form>
    </div>
  );
}
