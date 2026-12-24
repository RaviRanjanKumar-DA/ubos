'use client';

import { useState } from 'react';
import { MENU_ALWAYS, NAV, isNavLink, navSections } from '@ubos/shared';
import { Button, Card, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

/** Which pages the side menu shows for one business line (8.10). */
export function MenuPages({ workspaceId, hidden, onSaved }: { workspaceId: string; hidden: string[]; onSaved: () => Promise<unknown> }) {
  const [away, setAway] = useState(hidden);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const save = async () => {
    setBusy(true); setMsg(null);
    try { await api(`/api/v1/ready-setups/${workspaceId}/menu`, { method: 'PUT', body: { hidden: away } }); await onSaved(); setMsg({ kind: 'notice', text: t('Menu saved.') }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  return (
    <Card title={t('Pages in the menu')} actions={<><Button variant="ghost" disabled={!away.length} onClick={() => setAway([])}>{t('Show all')}</Button><Button disabled={busy} onClick={save}>{t('Save')}</Button></>}>
      <p className="m-0 mb-3 text-sm text-muted-foreground">{t('Untick a page to put it away from the side menu of this business line. It still opens from search and links, and what people may do does not change.')}</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {NAV.map((g) => (
          <fieldset key={g.id} className="m-0 min-w-0 border-0 p-0">
            <legend className="mb-1 p-0 text-sm font-semibold">{t(g.title ?? 'Work')}</legend>
            {navSections(g.items.filter(isNavLink)).map((p, n) => (
              <div key={p.title ?? n}>
                {p.title && <div className="mt-1.5 text-xs font-medium text-muted-foreground">{t(p.title)}</div>}
                {p.items.map((i) => (
                  <label key={i.href} className="flex items-center gap-2 py-0.5 text-sm">
                    <input type="checkbox" disabled={MENU_ALWAYS.includes(i.href)} checked={!away.includes(i.href)} onChange={(e) => setAway(e.target.checked ? away.filter((h) => h !== i.href) : [...away, i.href])} /> {t(i.label)}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        ))}
      </div>
    </Card>
  );
}
