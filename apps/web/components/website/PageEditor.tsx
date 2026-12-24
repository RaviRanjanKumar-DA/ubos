'use client';

import { useState } from 'react';
import { SITE_BLOCKS, SITE_LIMITS, type SiteBlockType, type SiteInfo } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { BlockList } from '@/components/marketing/BlockList';
import { SiteBlocks } from '@/components/site/SiteBlocks';
import { SiteShell } from '@/components/site/SiteShell';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { newBlock, website, type AdminPage, type WebsiteData } from '@/lib/website-admin';
import { AREA, BlockEditor } from './BlockEditor';

/** One page: its blocks on the left, how it looks on the right. */
export function PageEditor({ data, page, onSaved, onRemoved }: { data: WebsiteData; page: AdminPage; onSaved: () => Promise<void>; onRemoved: () => Promise<void> }) {
  const site = data.site!;
  const [p, setP] = useState(page);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const home = page.slug === '';
  const changed = JSON.stringify(p) !== JSON.stringify(page);
  const pages = data.pages.map((x) => ({ value: `/${x.slug}`, label: x.title }));
  const save = async () => {
    setBusy(true); setMsg(null);
    const { id: _id, slug, isHidden, ...rest } = p;
    try { await website(`/pages/${page.id}`, 'PATCH', home ? rest : { ...rest, slug, isHidden }); await onSaved(); setMsg({ kind: 'notice', text: site.isPublished && !p.isHidden ? t('Saved. The website shows it within a minute.') : t('Saved.') }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  const remove = async () => {
    if (!(await askConfirm(t('Remove the page “{title}”? This cannot be undone.', { title: page.title }), t('Remove')))) return;
    try { await website(`/pages/${page.id}`, 'DELETE'); await onRemoved(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
  };
  const view = { ...site, info: site.info as SiteInfo, pages: data.pages.filter((x) => !x.isHidden || x.id === p.id).map((x) => (x.id === p.id ? p : x)) };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <Card title={p.title || t('Page')} actions={<Button disabled={busy || !changed} onClick={save}>{busy ? t('Saving…') : t('Save page')}</Button>}>
          <Message kind={msg?.kind}>{msg?.text}</Message>
          <BlockList blocks={p.blocks} onChange={(blocks) => setP({ ...p, blocks })} label={(b) => t(SITE_BLOCKS[b.type]?.label ?? b.type)}
            render={(b, set) => <BlockEditor block={b} onChange={set} forms={data.forms} pages={pages} />} />
          {p.blocks.length < SITE_LIMITS.blocks && (
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('Add a block')}>
              {(Object.keys(SITE_BLOCKS) as SiteBlockType[]).map((k) => <Button key={k} size="sm" variant="outline" onClick={() => setP({ ...p, blocks: [...p.blocks, newBlock(k, data.forms[0]?.value ?? '')] })}>+ {t(SITE_BLOCKS[k].label)}</Button>)}
            </div>
          )}
        </Card>
        <Card title={t('Page settings')}>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={t('Title')}><Input maxLength={80} value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} /></Field>
            {!home && <Field label={t('Address')} hint={`/${p.slug}`}><Input maxLength={60} value={p.slug} onChange={(e) => setP({ ...p, slug: e.target.value })} /></Field>}
            {!home && <Field label={t('Who can see it')}><Select value={p.isHidden ? 'hidden' : 'shown'} onChange={(e) => setP({ ...p, isHidden: e.target.value === 'hidden' })} options={[['shown', t('Everyone')], ['hidden', t('Nobody yet (draft)')]]} /></Field>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.inMenu} onChange={(e) => setP({ ...p, inMenu: e.target.checked })} /> {t('Show in the menu')}</label>
            <Field className="md:col-span-2" label={t('Title shown in Google')}><Input maxLength={120} value={p.seoTitle} onChange={(e) => setP({ ...p, seoTitle: e.target.value })} /></Field>
            <Field className="md:col-span-2" label={t('Description shown in Google')}><textarea className={AREA} rows={2} maxLength={300} value={p.seoDescription} onChange={(e) => setP({ ...p, seoDescription: e.target.value })} /></Field>
          </div>
          {!home && <div className="mt-3"><Button size="sm" variant="ghost" onClick={remove}>{t('Remove page')}</Button></div>}
        </Card>
      </div>
      <Card className="min-w-0 self-start xl:sticky xl:top-20" title={t('How it looks')}>
        {/* Half size, so the wide layout fits; the transform keeps the WhatsApp button inside the box. Links do not open here. */}
        <div className="max-h-[75vh] overflow-y-auto rounded-md border border-solid border-border">
          <div inert className="[transform:translateZ(0)] md:[zoom:0.5]">
            <SiteShell site={view} base="" current={p.slug}><SiteBlocks blocks={p.blocks} site={view} base="" form={() => <div className="rounded-lg border-2 border-dashed border-neutral-300 p-10 text-center text-neutral-600">{t('Your enquiry form shows here')}</div>} /></SiteShell>
          </div>
        </div>
      </Card>
    </div>
  );
}
