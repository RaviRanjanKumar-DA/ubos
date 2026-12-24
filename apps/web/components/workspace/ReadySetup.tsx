'use client';

import { useCallback, useEffect, useState } from 'react';
import { NAV, PACK_PARTS, PACK_PART_KEYS, isNavLink, type PackPart } from '@ubos/shared';
import { Badge, Button, Card, Field, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

interface Plan {
  stages: { mode: 'replace' | 'add' | 'skip'; pipeline: string; names: string[] }; fields: string[]; lists: { sources: string[]; lostReasons: string[]; labels: string[] };
  messages: { script: string | null; replies: string[]; email: string | null }; process: { name: string; steps: string[]; mode: 'auto' | 'manual' | 'skip' }; menu: string[];
}
interface Type { key: string; label: string; example: string }
const PAGE = new Map(NAV.flatMap((g) => g.items.filter(isNavLink).map((i) => [i.href, i.label])));

/** What one part would add, in words. An empty list means it is all there already. */
function detail(p: Plan, k: PackPart): { items: string[]; note?: string } {
  switch (k) {
    case 'stages': return p.stages.mode === 'skip' ? { items: [] } : { items: p.stages.names, note: p.stages.mode === 'replace' ? t('These take the place of the starting stages, which are not used yet.') : t('Added as a new pipeline “{name}”. Your present stages and leads stay as they are.', { name: p.stages.pipeline }) };
    case 'fields': return { items: p.fields };
    case 'lists': return { items: [...p.lists.sources, ...p.lists.lostReasons, ...p.lists.labels] };
    case 'messages': return { items: [p.messages.script, ...p.messages.replies, p.messages.email].filter((x): x is string => !!x) };
    case 'process': return p.process.mode === 'skip' ? { items: [] } : { items: p.process.steps, note: p.process.mode === 'auto' ? t('Starts by itself when a lead is won.') : t('You already have a process that starts on a win, so this one is started by hand.') };
    case 'menu': return { items: p.menu.map((h) => t(PAGE.get(h) ?? h)), note: t('These pages are put away from the side menu of this business line. “Show all pages” at the bottom of the menu brings them back any time.') };
  }
}

/** Choose the kind of business, see exactly what would be added, then add all or some of it (8.10). */
export function ReadySetup({ workspaceId, onAdded }: { workspaceId: string; onAdded: () => Promise<unknown> }) {
  const [types, setTypes] = useState<Type[] | null>(null);
  const [key, setKey] = useState('');
  const [language, setLanguage] = useState('en');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [off, setOff] = useState<PackPart[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const fail = (e: unknown) => setMsg({ kind: 'error', text: errorText(e) });
  useEffect(() => { api<{ language: string; types: Type[] }>('/api/v1/ready-setups').then((r) => { setTypes(r.types); setLanguage(r.language); }).catch(fail); }, []);
  const look = useCallback(async () => { if (key) setPlan(await api<Plan>(`/api/v1/ready-setups/${workspaceId}/${key}?language=${language}`)); }, [workspaceId, key, language]);
  useEffect(() => { look().catch(fail); }, [look]);

  const parts = plan ? PACK_PART_KEYS.map((k) => ({ k, ...detail(plan, k) })) : [];
  const chosen = parts.filter((p) => p.items.length && !off.includes(p.k)).map((p) => p.k);
  const add = async () => {
    setBusy(true); setMsg(null);
    try { await api(`/api/v1/ready-setups/${workspaceId}/${key}`, { method: 'POST', body: { parts: chosen, language } }); await onAdded(); await look(); setMsg({ kind: 'notice', text: t('Added. Change anything you like in the other tabs.') }); } catch (e) { fail(e); }
    setBusy(false);
  };
  return (
    <Card title={t('Ready setup')}>
      <p className="m-0 mb-3 text-sm text-muted-foreground">{t('Choose your kind of business. You see everything first, and nothing you already have is changed or removed.')}</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="radiogroup" aria-label={t('Kind of business')}>
        {types?.map((x) => (
          <button key={x.key} type="button" role="radio" aria-checked={key === x.key} onClick={() => { setKey(x.key); setOff([]); setMsg(null); }}
            className={`cursor-pointer rounded-lg border border-solid bg-card p-3 text-left [font:inherit] text-foreground ${key === x.key ? 'border-brand outline outline-2 outline-brand' : 'border-border'}`}>
            <b>{t(x.label)}</b><span className="mt-1 block text-xs text-muted-foreground">{t(x.example)}</span>
          </button>
        ))}
      </div>
      {plan && (
        <>
          <div className="my-4 max-w-xs"><Field label={t('Language of the messages')}><Select value={language} onChange={(e) => setLanguage(e.target.value)} options={[['en', 'English'], ['hi', 'हिंदी']]} /></Field></div>
          <ul className="m-0 flex list-none flex-col p-0">
            {parts.map(({ k, items, note }) => (
              <li key={k} className="flex items-start gap-3 border-0 border-t border-solid border-border py-3">
                <input id={`part-${k}`} type="checkbox" className="mt-1" disabled={!items.length} checked={chosen.includes(k)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== k) : [...off, k])} />
                <div className="min-w-0">
                  <label htmlFor={`part-${k}`}><b>{t(PACK_PARTS[k])}</b></label>
                  {items.length ? <div className="mt-1 flex flex-wrap gap-1">{items.map((i) => <Badge key={i} tone="grey">{i}</Badge>)}</div> : <div className="text-sm text-muted-foreground">{t('You have all of this already.')}</div>}
                  {note && items.length > 0 && <p className="m-0 mt-1 text-sm text-muted-foreground">{note}</p>}
                </div>
              </li>
            ))}
          </ul>
          <Button disabled={busy || !chosen.length} onClick={add}>{busy ? t('Adding…') : t('Add to this business line')}</Button>
        </>
      )}
    </Card>
  );
}
