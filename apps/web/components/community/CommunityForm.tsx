'use client';

import { useState } from 'react';
import { Button, Field, Input, Message } from '@/components/ui';
import { t } from '@/lib/i18n';
import { failText } from './types';

export interface CommunitySettings { name: string; about: string; forAll: boolean; packageIds: string[]; membersPost: boolean }
/** Name, who may come in and who writes. */
export function CommunityForm({ start, products, save, button }: { start: CommunitySettings; products: { id: string; name: string }[]; save: (s: CommunitySettings) => Promise<void>; button: string }) {
  const [s, setS] = useState(start), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await save({ ...s, packageIds: s.forAll ? [] : s.packageIds }); } catch (x) { setErr(failText(x)); } setBusy(false); };
  return (
    <form onSubmit={send} className="flex max-w-xl flex-col gap-4">
      <Message kind="error">{err}</Message>
      <Field label={t('Name')}><Input required minLength={2} maxLength={80} value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
      <Field label={t('What is it about?')} hint={t('Members read this at the top. Your rules can stand here too.')}><textarea className="input" rows={3} maxLength={1000} value={s.about} onChange={(e) => setS({ ...s, about: e.target.value })} /></Field>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0 text-sm">
        <legend className="mb-1 p-0 font-medium">{t('Who may come in?')}</legend>
        <label className="flex items-center gap-2"><input type="radio" name="who" checked={!s.forAll} onChange={() => setS({ ...s, forAll: false })} />{t('Customers with active access to one of these:')}</label>
        {!s.forAll && <div className="ml-6 flex max-h-52 flex-col gap-1 overflow-y-auto">{products.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" checked={s.packageIds.includes(p.id)} onChange={(e) => setS({ ...s, packageIds: e.target.checked ? [...s.packageIds, p.id] : s.packageIds.filter((x) => x !== p.id) })} />{p.name}</label>)}{!products.length && <span className="text-muted-foreground">{t('No product gives access yet. Add a course or service product first.')}</span>}</div>}
        <label className="flex items-center gap-2"><input type="radio" name="who" checked={s.forAll} onChange={() => setS({ ...s, forAll: true })} />{t('Every customer who can sign in to the portal')}</label>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.membersPost} onChange={(e) => setS({ ...s, membersPost: e.target.checked })} />{t('Members may write posts. Without this they only comment and check in.')}</label>
      <div><Button type="submit" disabled={busy}>{button}</Button></div>
    </form>
  );
}
