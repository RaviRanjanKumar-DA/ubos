'use client';

import { useState } from 'react';
import { BRAND, LOGO_FONTS, LOGO_ICONS, LOGO_LAYOUTS, LOGO_PALETTES, LOGO_SHAPES, iconsFor, quickLogos, type LogoIcon, type LogoSpec } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { brand, drawLogo, fileName, logoPng, saveFile, uploadLogo, type Kit, type KitView } from '@/lib/brand';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { LogoArt } from './LogoArt';
import { SavedLogo } from './SavedLogo';

type Idea = LogoSpec & { why?: string };
const opts = (o: Record<string, string | { label: string }>) => Object.entries(o).map(([k, v]) => [k, t(typeof v === 'string' ? v : v.label)] as [string, string]);

/** Makes a logo from ideas (AI or built in), changes it, saves it and downloads it. */
export function LogoTab({ view, name, canManage, canPortal, reload }: { view: KitView; name: Partial<Kit>; canManage: boolean; canPortal: boolean; reload: () => Promise<void> }) {
  const k = { ...view.kit, ...name };
  const [f, setF] = useState({ name: k.name, tagline: k.tagline, about: k.about });
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [round, setRound] = useState(0);
  const [spec, setSpec] = useState<LogoSpec | null>(name.name ? null : view.kit.spec);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const run = async (what: string, job: () => Promise<string | void>) => { setMsg(null); setBusy(what); try { const text = await job(); if (text) setMsg({ kind: 'notice', text }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } setBusy(''); };
  const quick = (e: React.FormEvent) => { e.preventDefault(); setMsg(null); setIdeas(quickLogos(f.name.trim(), f.tagline.trim(), f.about, round)); setRound(round + 1); };
  const askAi = () => run('ai', async () => { const r = await brand<{ ideas: Idea[] }>('/logo-ideas', 'POST', f); setIdeas(r.ideas); if (!r.ideas.length) throw new Error(t('No usable ideas came back. Please try again.')); });
  const choose = ({ why: _why, ...s }: Idea) => { setSpec(s); setMsg(null); };
  const set = (patch: Partial<LogoSpec>) => setSpec((s) => s && { ...s, ...patch });
  const save = () => run('save', async () => {
    if (!spec) return;
    await uploadLogo(await logoPng(spec), false);
    await brand('', 'PUT', { name: spec.name, tagline: spec.tagline, about: f.about.trim(), color: spec.color, accent: spec.accent, spec });
    await reload();
    return t('Logo saved. Your visiting card and letterhead use it now.');
  });
  const own = (file: File | undefined) => file && run('own', async () => {
    if (file.size > BRAND.logoBytes) throw new Error(t('Choose a picture under 2 MB'));
    if (view.hasLogo && !(await askConfirm(t('Use this picture in place of the saved logo?'), t('Use this picture')))) return;
    await uploadLogo(file, true); setSpec(null); await reload();
    return t('Logo saved. Your visiting card and letterhead use it now.');
  });
  const base = spec ? fileName(spec.name) : '';
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {view.hasLogo && !name.name && <SavedLogo view={view} canPortal={canPortal} run={run} />}
      {canManage && (
        <Card title={t('Make a logo')}>
          <form onSubmit={quick} className="grid gap-3 md:grid-cols-3">
            <Field label={t('Name')}><Input required maxLength={BRAND.nameMax} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label={t('Tagline (optional)')}><Input maxLength={BRAND.taglineMax} value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
            <Field label={t('What does the business do?')}><Input maxLength={300} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></Field>
            <div className="flex flex-wrap items-center gap-2 md:col-span-3">
              {view.aiOn && <Button disabled={!!busy || !f.name.trim()} onClick={askAi}>{busy === 'ai' ? t('Thinking…') : t('Ideas from AI')}</Button>}
              <Button type="submit" variant={view.aiOn ? 'outline' : 'primary'}>{ideas.length ? t('Show more logos') : t('Show logos')}</Button>
              <label className="cursor-pointer text-sm underline focus-within:outline-2">{busy === 'own' ? t('Saving…') : t('I already have a logo')}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { own(e.target.files?.[0]); e.target.value = ''; }} /></label>
            </div>
          </form>
          {!!ideas.length && (
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {ideas.map((i, n) => (
                <button key={n} type="button" onClick={() => choose(i)} title={i.why} className="flex cursor-pointer flex-col gap-1 rounded-md border border-solid border-border bg-white p-2 hover:border-brand focus-visible:border-brand">
                  <span className="h-28 w-full"><LogoArt spec={i} /></span>
                  {i.why && <span className="text-left text-xs text-neutral-600">{i.why}</span>}
                </button>
              ))}
            </div>
          )}
        </Card>
      )}
      {canManage && spec && (
        <Card title={t('Change and save')}>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              <div className="h-52 rounded-md border border-solid border-border bg-white p-4"><LogoArt spec={spec} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="h-24 rounded-md p-3" style={{ background: spec.color }}><LogoArt spec={spec} ink="white" /></div>
                <div className="h-24 rounded-md border border-solid border-border bg-white p-3"><LogoArt spec={spec} ink="black" /></div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={!!busy || !spec.name.trim()} onClick={save}>{busy === 'save' ? t('Saving…') : t('Save logo')}</Button>
                <Button variant="outline" disabled={!!busy} onClick={() => run('dl', async () => saveFile(await logoPng(spec, 'color', undefined, 2400), `${base}.png`))}>PNG</Button>
                <Button variant="outline" disabled={!!busy} onClick={() => run('dl', async () => saveFile(await logoPng(spec, 'white', undefined, 2400), `${base}-white.png`))}>{t('White PNG')}</Button>
                <Button variant="outline" disabled={!!busy} onClick={() => run('dl', async () => saveFile(new Blob([(await drawLogo(spec)).svg], { type: 'image/svg+xml' }), `${base}.svg`))}>SVG</Button>
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('Name')}><Input maxLength={BRAND.nameMax} value={spec.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                <Field label={t('Tagline (optional)')}><Input maxLength={BRAND.taglineMax} value={spec.tagline} onChange={(e) => set({ tagline: e.target.value })} /></Field>
                <Field label={t('Layout')}><Select value={spec.layout} onChange={(e) => set({ layout: e.target.value as LogoSpec['layout'] })} options={opts(LOGO_LAYOUTS)} /></Field>
                <Field label={t('Letters')}><Select value={spec.font} onChange={(e) => set({ font: e.target.value as LogoSpec['font'] })} options={opts(LOGO_FONTS)} /></Field>
              </div>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Colours')}>
                {Object.entries(LOGO_PALETTES).map(([key, [a, b]]) => <button key={key} type="button" aria-label={key} aria-pressed={spec.color === a} onClick={() => set({ color: a, accent: b })} className="h-8 w-8 cursor-pointer rounded-full border-2 border-solid border-border aria-pressed:border-foreground" style={{ background: `linear-gradient(135deg, ${a} 60%, ${b} 60%)` }} />)}
                <input type="color" aria-label={t('Main colour')} className="h-8 w-10 cursor-pointer" value={spec.color} onChange={(e) => set({ color: e.target.value })} />
                <input type="color" aria-label={t('Second colour')} className="h-8 w-10 cursor-pointer" value={spec.accent} onChange={(e) => set({ accent: e.target.value })} />
              </div>
              {spec.layout !== 'text' && (
                <>
                  <Field label={t('Shape')}><Select value={spec.shape} onChange={(e) => set({ shape: e.target.value as LogoSpec['shape'] })} options={opts(LOGO_SHAPES)} /></Field>
                  <IconPicker value={spec.icon} color={spec.color} first={iconsFor(`${f.about} ${f.name}`)} onChange={(icon) => set({ icon })} />
                </>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** The pictures, the ones that fit the business first. */
function IconPicker({ value, color, first, onChange }: { value: LogoSpec['icon']; color: string; first: LogoIcon[]; onChange: (i: LogoSpec['icon']) => void }) {
  const all = [...new Set([...first, ...(Object.keys(LOGO_ICONS) as LogoIcon[])])];
  const box = 'flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-solid border-border bg-white p-0 aria-pressed:border-2 aria-pressed:border-foreground';
  return (
    <div role="group" aria-label={t('Picture')} className="flex max-h-44 flex-wrap gap-1 overflow-y-auto">
      <button type="button" className={`${box} text-xs font-bold`} style={{ color }} aria-pressed={value === 'letters'} onClick={() => onChange('letters')}>Aa</button>
      {all.map((i) => (
        <button key={i} type="button" aria-label={i} className={box} aria-pressed={value === i} onClick={() => onChange(i)}>
          {/* Our own fixed drawings from @ubos/shared, never text from a person. */}
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: LOGO_ICONS[i] }} />
        </button>
      ))}
    </div>
  );
}
