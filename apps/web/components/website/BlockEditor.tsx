'use client';

import { siteBlockDef, type SiteBlock, type SiteField, type SiteItem } from '@ubos/shared';
import { Button, Field, Input, Select } from '@/components/ui';
import { t } from '@/lib/i18n';
import { PictureInput } from './PictureInput';

type Opt = { value: string; label: string };
export const AREA = 'w-full rounded-md border border-solid border-input bg-transparent px-3 py-2 text-base md:text-sm';

function One({ f, value, onChange, forms, pages }: { f: SiteField; value: string; onChange: (v: string) => void; forms: Opt[]; pages: Opt[] }) {
  const label = t(f.label);
  if (f.kind === 'picture') return <PictureInput label={label} value={value} onChange={onChange} />;
  if (f.kind === 'form') return forms.length ? <Field label={label}><Select value={value} onChange={(e) => onChange(e.target.value)} options={[...(forms.some((x) => x.value === value) ? [] : [['', t('Choose…')] as [string, string]]), ...forms.map((x) => [x.value, x.label] as [string, string])]} /></Field> : <p className="m-0 text-sm text-destructive">{t('Make a web form first (Integrations → Web forms).')}</p>;
  if (f.kind === 'link') {
    const own = !value || pages.some((p) => p.value === value);
    return (
      <Field label={label}>
        <div className="flex flex-col gap-2">
          <Select aria-label={label} value={own ? value : 'other'} onChange={(e) => onChange(e.target.value === 'other' ? 'https://' : e.target.value)} options={[['', t('Nothing')], ...pages.map((p) => [p.value, p.label] as [string, string]), ['other', t('Another address')]]} />
          {!own && <Input aria-label={t('Address')} maxLength={f.max} value={value} placeholder="https://" onChange={(e) => onChange(e.target.value)} />}
        </div>
      </Field>
    );
  }
  return <Field label={label}>{f.kind === 'long' ? <textarea className={AREA} rows={3} maxLength={f.max} value={value} onChange={(e) => onChange(e.target.value)} /> : <Input maxLength={f.max} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
}

/** The boxes of one block, drawn from the block list in @ubos/shared. */
export function BlockEditor({ block, onChange, forms, pages }: { block: SiteBlock; onChange: (b: SiteBlock) => void; forms: Opt[]; pages: Opt[] }) {
  const def = siteBlockDef(block.type);
  if (!def) return null;
  const items = block.items ?? [];
  const setItem = (i: number, next: SiteItem) => onChange({ ...block, items: items.map((x, j) => (j === i ? next : x)) });
  return (
    <div className="flex flex-col gap-3 pt-2">
      {def.fields.map((f) => <One key={f.key} f={f} value={(block[f.key] as string | undefined) ?? ''} onChange={(v) => onChange({ ...block, [f.key]: v })} forms={forms} pages={pages} />)}
      {def.list && items.map((x, i) => (
        <fieldset key={i} className="m-0 flex min-w-0 flex-col gap-3 rounded-md border border-solid border-border p-3">
          <legend className="px-1 text-sm">{t(def.list!.label)} {i + 1}</legend>
          {def.list!.fields.map((f) => <One key={f.key} f={f} value={x[f.key] ?? ''} onChange={(v) => setItem(i, { ...x, [f.key]: v })} forms={forms} pages={pages} />)}
          {items.length > 1 && <div><Button size="sm" variant="ghost" onClick={() => onChange({ ...block, items: items.filter((_, j) => j !== i) })}>{t('Remove')}</Button></div>}
        </fieldset>
      ))}
      {def.list && items.length < def.list.max && <div><Button size="sm" variant="outline" onClick={() => onChange({ ...block, items: [...items, {}] })}>+ {t(def.list.label)}</Button></div>}
    </div>
  );
}
