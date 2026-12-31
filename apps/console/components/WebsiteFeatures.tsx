'use client';

import { useState } from 'react';
import { FEATURE_GROUPS, isNewFeature, isShown, type Feature, type FeatureChoices } from '@ubos/shared';
import { platformApi } from '@ubos/ui/api';
import { Badge, Button, Card, DataTable, Message } from '@ubos/ui/kit';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { webPath } from '../lib/paths';
import { TEXTS_PATH, type TextsAnswer } from '../lib/website';
import { FeatureWords } from './FeatureWords';

const PATH = '/platform/v1/site-features';
type Choices = { choices: FeatureChoices };

/** Platform Console → Website features: every feature the public website lists, with a switch for each. */
export function WebsiteFeatures() {
  const qc = useQueryClient();
  const { data, error } = usePlatform<Choices>(PATH);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState('');
  const { data: words } = usePlatform<TextsAnswer>(TEXTS_PATH);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  if (!data) return error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  const { choices } = data;
  const all = FEATURE_GROUPS.flatMap((g) => g.features);
  const on = all.filter((f) => isShown(f, choices)).length;
  const now = new Date();
  const change = async (f: Feature, show: boolean) => {
    setBusy(f.id);
    setMsg(null);
    try {
      qc.setQueryData(platformKey(PATH), await platformApi<Choices>(`${PATH}/${f.id}`, { method: 'PUT', body: { show } }));
      setMsg({ kind: 'notice', text: `${f.title} is ${show ? 'on' : 'off'}. The website follows within about 5 minutes.` });
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
    setBusy('');
  };
  return (
    <>
      <p className="mt-0">{on} of {all.length} features are on the website, on the home page, the Features page and in the menus. Reword any of them with Edit. <a href={webPath('/features')} target="_blank" rel="noreferrer">Open the Features page</a></p>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {FEATURE_GROUPS.map((g) => (
        <Card key={g.id} title={g.title}>
          <DataTable rows={g.features} rowKey={(f) => f.id} columns={[
            { key: 'title', label: 'Feature', render: (f) => { const own = words?.texts.features[f.id]; return open === f.id && words ? <FeatureWords f={f} own={own} onDone={() => setOpen('')} /> : <><b>{own?.title || f.title}</b> {isNewFeature(f, now) && <Badge>New</Badge>} {own && <Badge tone="grey">Your words</Badge>}<div className="small muted">{f.waits && !isShown(f, choices) ? f.waits : own?.text || f.text}</div></>; } },
            { key: 'state', label: 'On the website', render: (f) => (isShown(f, choices) ? <Badge tone="ok">Shown</Badge> : <Badge tone="grey">Hidden</Badge>) },
            { key: 'do', label: '', align: 'right', render: (f) => { const s = isShown(f, choices); return <span className="flex justify-end gap-2"><Button size="sm" variant="ghost" disabled={!words} aria-label={`Edit the text of ${f.title}`} onClick={() => setOpen(open === f.id ? '' : f.id)}>Edit</Button><Button size="sm" variant="outline" disabled={busy === f.id} aria-label={`${s ? 'Hide' : 'Show'} ${f.title}`} onClick={() => change(f, !s)}>{s ? 'Hide' : 'Show'}</Button></span>; } },
          ]} />
        </Card>
      ))}
    </>
  );
}
