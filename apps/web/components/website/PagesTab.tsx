'use client';

import { useState } from 'react';
import { SITE_LIMITS } from '@ubos/shared';
import { Badge, Button, Message } from '@/components/ui';
import { askText } from '@/components/Dialogs';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { website, type WebsiteData } from '@/lib/website-admin';
import { PageEditor } from './PageEditor';

/** The pages of the site: choose, add, change the order, edit. */
export function PagesTab({ data, reload }: { data: WebsiteData; reload: () => Promise<void> }) {
  const [id, setId] = useState<string | undefined>(data.pages[0]?.id);
  const [err, setErr] = useState('');
  const page = data.pages.find((p) => p.id === id) ?? data.pages[0];
  const at = data.pages.indexOf(page);
  const run = async (job: () => Promise<unknown>) => { setErr(''); try { await job(); } catch (e) { setErr(errorText(e)); } };
  const add = async () => { const title = await askText(t('Name of the new page')); if (title) run(async () => { const r = await website<{ id: string }>('/pages', 'POST', { title }); await reload(); setId(r.id); }); };
  const move = (by: number) => run(async () => { const ids = data.pages.map((p) => p.id); ids.splice(at + by, 0, ids.splice(at, 1)[0]); await website('/pages/order', 'POST', { ids }); await reload(); });
  return (
    <div className="flex flex-col gap-3">
      <Message kind="error">{err}</Message>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Pages')}>
        {data.pages.map((p) => <Button key={p.id} size="sm" variant={p.id === page.id ? 'primary' : 'outline'} aria-pressed={p.id === page.id} onClick={() => setId(p.id)}>{p.title}{p.isHidden && <> <Badge tone="grey">{t('Draft')}</Badge></>}</Button>)}
        {data.pages.length < SITE_LIMITS.pages && <Button size="sm" variant="ghost" onClick={add}>+ {t('New page')}</Button>}
        {data.pages.length > 1 && <><Button size="sm" variant="ghost" disabled={at === 0} aria-label={t('Move the page to the left in the menu')} onClick={() => move(-1)}>←</Button><Button size="sm" variant="ghost" disabled={at === data.pages.length - 1} aria-label={t('Move the page to the right in the menu')} onClick={() => move(1)}>→</Button></>}
      </div>
      <PageEditor key={page.id} data={data} page={page} onSaved={reload} onRemoved={async () => { setId(undefined); await reload(); }} />
    </div>
  );
}
