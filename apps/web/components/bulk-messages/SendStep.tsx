'use client';

import { useState } from 'react';
import { BULK_LEFT, BULK_REPEATS, bulkMinutes, fillOne as fill, WA_CATEGORIES, waText, type BulkLeft } from '@ubos/shared';
import { Button, Field, Input, Message, Select, Stat, StatRow } from '@/components/ui';
import { BULK_API, bulkApi, startBody, type BulkInput, type BulkPreview, type BulkTemplate } from '@/lib/bulk-messages';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istAt, istWhen, toIstInput } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { askConfirm } from '@/components/Dialogs';

/** Step 3: who gets it, what it costs, a trial to oneself, and when it goes out. */
export function SendStep({ id, f, set, save, template, onStarted }: { id: string; f: BulkInput; set: (x: Partial<BulkInput>) => void; save: (x: Partial<BulkInput>) => Promise<void>; template: BulkTemplate | undefined; onStarted: (text: string) => void }) {
  const view = useApi<BulkPreview>(`${BULK_API}/${id}/preview`, { deps: [f.skipDays] }), p = view.data;
  const [when, setWhen] = useState<'now' | 'later'>('now'), [at, setAt] = useState(toIstInput(istAt(10, 1))), [repeat, setRepeat] = useState('none'), [until, setUntil] = useState('');
  const [to, setTo] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const run = async (job: () => Promise<void>) => { setBusy(true); setMsg(null); try { await job(); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const change = (x: Partial<BulkInput>) => void run(async () => { await save(x); set(x); });
  const trial = () => run(async () => { await bulkApi(`/${id}/trial`, 'POST', { to }); setMsg({ kind: 'notice', text: t('A trial is on its way to {to}.', { to }) }); });
  const start = () => run(async () => {
    if (when === 'now' && !(await askConfirm(t('Send this message to {n} people now?', { n: p?.count ?? 0 })))) return;
    const r = await bulkApi<{ sendAt: string }>(`/${id}/start`, 'POST', startBody(when, at, repeat, until));
    const soon = new Date(r.sendAt).getTime() - Date.now() < 60_000;
    onStarted(soon ? t('Sending has started.') : t('Planned. It goes out on {when}.', { when: istWhen(r.sendAt) }));
  });
  const left = Object.entries(p?.left ?? {}).filter(([, n]) => n > 0), first = p?.sample[0];
  const words = first && (template ? (template.channel === 'whatsapp' ? waText({ body: template.body, variables: f.fill.length ? f.fill : template.variables, extras: template.extras }, (k) => fill(k, first.values)) : template.body.replace(/\{\{(\d+)\}\}/g, (_, n) => fill((f.fill.length ? f.fill : template.variables)[Number(n) - 1] ?? '', first.values))) : (f.body ?? '').replace(/\{\{\s*([a-z0-9_:]+)\s*\}\}/g, (_, k) => fill(k, first.values)));
  return (
    <div className="flex flex-col gap-5">
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      <Message kind="error">{view.error?.message}</Message>
      <Message kind="error">{p?.blocked ? t(p.blocked) : undefined}</Message>
      {!p && !view.error && <p className="m-0 text-sm">{t('Counting the people…')}</p>}
      {p && (
        <>
          <StatRow>
            <Stat label={t('People who get it')} value={p.count.toLocaleString('en-IN')} />
            <Stat label={t('Left out')} value={(p.found - p.count > 0 ? p.found - p.count : 0).toLocaleString('en-IN')} />
            <Stat label={t('Takes about')} value={t('{n} min', { n: bulkMinutes(p.count, f.perMinute) })} />
            {p.cost && <Stat label={t('Meta’s price, about')} value={`₹${p.cost.rupees.toLocaleString('en-IN')}`} note={`${t(WA_CATEGORIES[p.cost.category as keyof typeof WA_CATEGORIES] ?? p.cost.category)}, ${t('with GST')}`} />}
          </StatRow>
          {!!p.cost?.abroad && <p className="m-0 text-sm text-muted-foreground">{t('{n} numbers are outside India. Meta charges its price of that country for them.', { n: p.cost.abroad })}</p>}
          {p.tier !== null && p.count > p.tier && <Message kind="error">{t('Your number may write to {tier} new people in 24 hours. Meta refuses the rest today, so choose a smaller group or send in parts.', { tier: p.tier.toLocaleString('en-IN') })}</Message>}
          {left.length > 0 && <ul className="m-0 list-disc pl-5 text-sm">{left.map(([k, n]) => <li key={k}>{t(BULK_LEFT[k as BulkLeft] ?? k)}: {n}</li>)}</ul>}
          {first && words && <div className="max-w-xl rounded-lg bg-secondary p-3 text-sm"><b>{t('For {name}:', { name: first.name ?? first.address ?? '' })}</b><p className="mt-1 mb-0 whitespace-pre-wrap break-words">{words}</p></div>}
          <div className="flex flex-wrap items-end gap-2"><Field label={f.channel === 'email' ? t('Try it on your own email') : t('Try it on your own mobile')}><Input value={to} maxLength={160} inputMode={f.channel === 'email' ? 'email' : 'tel'} onChange={(e) => setTo(e.target.value)} /></Field><Button variant="outline" disabled={busy || to.trim().length < 5 || !!p.blocked} onClick={() => void trial()}>{t('Send a trial')}</Button></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {f.purpose === 'marketing' && <Field label={t('Leave out who got marketing in the last')}><Select value={String(f.skipDays)} disabled={busy} onChange={(e) => change({ skipDays: Number(e.target.value) })} options={[['0', t('Leave out nobody')], ...[1, 3, 7, 15, 30].map((n) => [String(n), t('{n} days', { n })] as [string, string])]} /></Field>}
            <Field label={t('Speed')}><Select value={String(f.perMinute)} disabled={busy} onChange={(e) => change({ perMinute: Number(e.target.value) })} options={[...new Set([20, 60, 300, 600, f.perMinute])].sort((a, b) => a - b).map((n) => [String(n), t('{n} in a minute', { n })])} /></Field>
            {f.purpose !== 'marketing' && <label className="flex items-start gap-2 text-sm sm:mt-7"><input type="checkbox" className="mt-1" checked={f.dayOnly} disabled={busy} onChange={(e) => change({ dayOnly: e.target.checked })} />{t('Only from 9 am to 9 pm')}</label>}
          </div>
          {f.purpose === 'marketing' && <p className="m-0 text-sm text-muted-foreground">{t('Marketing goes out only from 10 am to 9 pm. What is left over waits until the next morning.')}</p>}
          <div className="flex flex-col gap-3 border-0 border-t border-solid border-border pt-4">
            <div className="flex flex-wrap gap-4 text-sm">{(['now', 'later'] as const).map((k) => <label key={k} className="flex items-center gap-2"><input type="radio" name="when" checked={when === k} onChange={() => setWhen(k)} />{k === 'now' ? t('Send now') : t('Plan it, or repeat it')}</label>)}</div>
            {when === 'later' && (
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('Day and time (India)')}><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
                <Field label={t('Repeat')} hint={repeat !== 'none' ? t('Each time UBOS looks up the people afresh.') : undefined}><Select value={repeat} onChange={(e) => setRepeat(e.target.value)} options={Object.entries(BULK_REPEATS).map(([k, l]) => [k, t(l)])} /></Field>
                {repeat !== 'none' && <Field label={t('Until (optional)')}><Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>}
              </div>
            )}
            <div><Button disabled={busy || !!p.blocked || (when === 'now' && !p.count) || (when === 'later' && !at)} onClick={() => void start()}>{when === 'now' ? t('Send to {n} people', { n: p.count }) : t('Plan it')}</Button></div>
          </div>
        </>
      )}
    </div>
  );
}

