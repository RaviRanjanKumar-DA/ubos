'use client';

import { useState } from 'react';
import { LEGAL_LIMITS, legalMissing, type SiteLegal, type SiteLegalSetting } from '@ubos/shared';
import { platformApi } from '@ubos/ui/api';
import { Badge, Button, Card, Field, Input, Message } from '@ubos/ui/kit';
import { Textarea } from '@ubos/ui/components/textarea';
import { platformKey, usePlatform, useQueryClient } from '@ubos/ui/query';
import { errText, type Msg } from '../lib/settings';

const PATH = '/platform/v1/site-legal';
type Saved = SiteLegalSetting & { saved: boolean };
const FIELDS: [keyof SiteLegal, string, string?][] = [
  ['name', 'Legal name', 'As registered: the company, or your own name for a proprietorship'],
  ['email', 'Contact email', 'Everybody can see it. Used for questions, refunds and complaints'],
  ['phone', 'Phone (optional)'],
  ['city', 'City of the courts', 'Named in the terms for a dispute'],
  ['grievance', 'Grievance officer', 'The person who answers complaints about personal data (DPDP Act)'],
];

/** Settings → Legal pages: the company details on the public terms, privacy and refund pages. */
export function LegalPages() {
  const { data, error } = usePlatform<Saved>(PATH);
  if (!data) return error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>;
  return <LegalForm data={data} />;
}

function LegalForm({ data }: { data: Saved }) {
  const qc = useQueryClient();
  const [f, setF] = useState(data);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const missing = legalMissing(f);
  const set = (k: keyof SiteLegal) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { saved: _s, ...body } = f;
    try {
      const next = await platformApi<Saved>(PATH, { method: 'PUT', body });
      qc.setQueryData(platformKey(PATH), next); setF(next);
      setMsg({ kind: 'notice', text: next.show ? 'Saved. The website shows it within 5 minutes.' : 'Saved. Nothing is public yet.' });
    } catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
    setBusy(false);
  };
  return (
    <Card title="Legal pages">
      <p className="small mt-0">{data.saved && data.show ? <Badge tone="ok">On the website</Badge> : <Badge tone="warn">The website still shows a draft</Badge>}</p>
      <p className="small muted">These details stand on the public Terms, Privacy, Disclaimer and Refund pages.{!data.saved && ' They are filled in from your company profile as a start.'} Have a lawyer read the pages once.</p>
      <form onSubmit={save}>
        <Message kind={msg?.kind}>{msg?.text}</Message>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {FIELDS.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}><Input type={k === 'email' ? 'email' : 'text'} maxLength={LEGAL_LIMITS[k]} value={f[k]} onChange={set(k)} /></Field>)}
        </div>
        <Field label="Registered address" className="mt-4 mb-4"><Textarea rows={2} maxLength={LEGAL_LIMITS.address} value={f.address} onChange={set('address')} /></Field>
        <label className="mb-3 flex items-center gap-2"><input type="checkbox" checked={f.show} disabled={!f.show && missing.length > 0} onChange={(e) => setF({ ...f, show: e.target.checked })} /> Show these details on the website</label>
        {missing.length > 0 && <p className="small muted">Still needed before they can be shown: {missing.join(', ')}.</p>}
        <Button type="submit" disabled={busy}>Save</Button>
      </form>
    </Card>
  );
}
