'use client';

import { useState } from 'react';
import { FAQS, INDUSTRIES, SITE_TEXT_LIMITS as MAX, shownFaqs, type Faq, type SiteTexts } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message } from '@ubos/ui/kit';
import { Textarea } from '@ubos/ui/components/textarea';
import { usePlatform } from '@ubos/ui/query';
import { TEXTS_PATH, useSaveTexts, type TextsAnswer } from '../lib/website';
import { TabPanels } from './layout';
import { WebsiteFeatures } from './WebsiteFeatures';

/** Platform Console → Website: everything the public website shows and says, one tab per part. */
export function Website({ tab }: { tab: string | null }) {
  const { data, error } = usePlatform<TextsAnswer>(TEXTS_PATH);
  const active = tab ?? 'features';
  const withTexts = (show: (t: SiteTexts) => React.ReactNode) => (data ? show(data.texts) : error ? <Message kind="error">{error.message}</Message> : <p className="muted">Loading…</p>);
  return (
    <>
      <TabPanels active={active} panels={{
        features: () => <WebsiteFeatures />,
        home: () => withTexts((t) => <HomeTexts t={t} />),
        questions: () => withTexts((t) => <Questions t={t} />),
        industries: () => withTexts((t) => <Industries t={t} />),
      }} />
    </>
  );
}

const HOME: ['headline' | 'demoUrl' | 'notice' | 'noticeUrl', string, string][] = [
  ['headline', 'Headline', 'Empty: “Every lead, call and rupee, in one place.”'],
  ['demoUrl', '“Request a demo” leads to', 'One of your own web forms, like /f/your-company/demo, or an https:// address. Empty: the free trial'],
  ['notice', 'Notice above the menu', 'For an offer or news, on every page of the website. Empty: no notice'],
  ['noticeUrl', 'The notice leads to', 'Optional: a page like /pricing, or an https:// address'],
];

function HomeTexts({ t }: { t: SiteTexts }) {
  const [f, setF] = useState({ headline: t.headline, intro: t.intro, demoUrl: t.demoUrl, notice: t.notice, noticeUrl: t.noticeUrl });
  const { save, msg, busy } = useSaveTexts();
  return (
    <Card title="Home page">
      <form className="max-w-2xl" onSubmit={(e) => { e.preventDefault(); void save(f); }}>
        <Message kind={msg?.kind}>{msg?.text}</Message>
        {HOME.map(([k, label, hint]) => <Field key={k} label={label} hint={hint} className="mb-4"><Input maxLength={MAX[k]} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
        <Field label="Text under the headline" hint="Empty: the text that comes with UBOS" className="mb-4"><Textarea rows={4} maxLength={MAX.intro} value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} /></Field>
        <Button type="submit" disabled={busy}>Save</Button>
      </form>
    </Card>
  );
}

function Questions({ t }: { t: SiteTexts }) {
  const [list, setList] = useState<Faq[]>(() => shownFaqs(t));
  const { save, msg, busy } = useSaveTexts();
  const change = (i: number, part: Partial<Faq>) => setList(list.map((x, n) => (n === i ? { ...x, ...part } : x)));
  const up = (i: number) => setList(list.map((x, n) => (n === i - 1 ? list[i] : n === i ? list[i - 1] : x)));
  const back = async () => { if (await save({ faqs: null })) setList(FAQS); };
  return (
    <Card title="Questions people ask">
      <p className="small muted mt-0">{t.faqs ? 'These are your own questions.' : 'These come with UBOS and are updated with new features. After you save, only your own list is shown.'}</p>
      <form className="max-w-2xl" onSubmit={(e) => { e.preventDefault(); void save({ faqs: list }); }}>
        {list.map((x, i) => (
          <div key={i} className="mb-4 border-b border-line pb-4">
            <Field label={`Question ${i + 1}`}><Input required minLength={3} maxLength={MAX.q} value={x.q} onChange={(e) => change(i, { q: e.target.value })} /></Field>
            <Field label="Answer" className="mt-2"><Textarea required minLength={3} rows={3} maxLength={MAX.a} value={x.a} onChange={(e) => change(i, { a: e.target.value })} /></Field>
            <div className="mt-2 flex gap-2">
              <Button type="button" size="sm" variant="ghost" disabled={!i} aria-label={`Move question ${i + 1} up`} onClick={() => up(i)}>Move up</Button>
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove question ${i + 1}`} onClick={() => setList(list.filter((_, n) => n !== i))}>Remove</Button>
            </div>
          </div>
        ))}
        <Message kind={msg?.kind}>{msg?.text}</Message>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>Save</Button>
          <Button type="button" variant="outline" disabled={list.length >= MAX.faqs} onClick={() => setList([...list, { q: '', a: '' }])}>Add a question</Button>
          {t.faqs && <Button type="button" variant="ghost" disabled={busy} onClick={back}>Use the original questions</Button>}
        </div>
      </form>
    </Card>
  );
}

function Industries({ t }: { t: SiteTexts }) {
  const { save, msg, busy } = useSaveTexts();
  return (
    <Card title="Industries">
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <DataTable rows={INDUSTRIES} rowKey={(i) => i.slug} columns={[
        { key: 'n', label: 'Industry', render: (i) => <><b>{i.name}</b><div className="small muted">{i.headline}</div></> },
        { key: 's', label: 'On the website', render: (i) => (t.hidden.includes(i.slug) ? <Badge tone="grey">Hidden</Badge> : <Badge tone="ok">Shown</Badge>) },
        { key: 'd', label: '', align: 'right', render: (i) => { const off = t.hidden.includes(i.slug); return <Button size="sm" variant="outline" disabled={busy} aria-label={`${off ? 'Show' : 'Hide'} ${i.name}`} onClick={() => save({ hidden: off ? t.hidden.filter((s) => s !== i.slug) : [...t.hidden, i.slug] })}>{off ? 'Show' : 'Hide'}</Button>; } },
      ]} />
    </Card>
  );
}
