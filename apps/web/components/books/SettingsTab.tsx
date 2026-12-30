'use client';

import { useState, type FormEvent } from 'react';
import { AccountSelect } from './AccountSelect';
import { OpeningCard } from './OpeningCard';
import { YearsCard } from './YearsCard';
import { askConfirm, askText } from '@/components/Dialogs';
import { Badge, Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { accountName, books, drCr, type Account, type BooksOpen } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { BOOK_GROUP_KEYS, BOOK_GROUPS, BOOK_MODES, categoryCode, type BookGroup } from '@ubos/shared';

const MODES: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer', cheque: 'Cheque', online: 'Paid online (gateway)' };

export function SettingsTab({ home, reload }: { home: BooksOpen; reload: () => void }) {
  const [err, setErr] = useState(''), [add, setAdd] = useState({ name: '', group: 'bank' as BookGroup, last4: '' }), can = home.mayManage, two = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2';
  const act = async (f: () => Promise<unknown>) => { setErr(''); try { await f(); reload(); return true; } catch (x) { setErr(errorText(x)); return false; } };
  const save = (body: unknown) => act(() => books('/settings', 'PUT', body)), own = home.accounts.filter((a) => a.own);
  const rename = async (a: Account) => { const name = await askText(t('New name of “{name}”', { name: a.name })); if (name) await act(() => books(`/accounts/${a.code.slice(2)}`, 'PATCH', { name })); };
  const archive = async (a: Account) => { if (a.archived || await askConfirm(t('Put “{name}” away? It stays in the old reports.', { name: a.name }), t('Put away'))) await act(() => books(`/accounts/${a.code.slice(2)}`, 'PATCH', { isArchived: !a.archived })); };
  return (
    <div className="flex flex-col gap-4">
      <Message kind="error">{err}</Message>
      <OpeningCard home={home} reload={reload} />
      <Card title={t('Own accounts')}>
        <p className="m-0 mb-3 text-sm text-muted">{t('One for every bank account, loan, vehicle or partner’s capital. The usual accounts are already there.')}</p>
        {!!own.length && <ul className="m-0 mb-4 flex list-none flex-col p-0 text-sm">{own.map((a) => <li key={a.code} className="flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-line py-2 first:border-t-0"><span className="min-w-0">{accountName(a)} {a.archived && <Badge>{t('Put away')}</Badge>}<span className="block text-xs text-muted">{t(BOOK_GROUPS[a.group].label)} · {drCr(a.paise)}</span></span>{can && <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => void rename(a)}>{t('Rename')}</Button><Button size="sm" variant="ghost" onClick={() => void archive(a)}>{a.archived ? t('Take back') : t('Put away')}</Button></span>}</li>)}</ul>}
        {can && (
          <form className={two} onSubmit={(e: FormEvent) => { e.preventDefault(); void act(() => books('/accounts', 'POST', { name: add.name, group: add.group, last4: add.group === 'bank' && add.last4 ? add.last4 : null })).then((ok) => { if (ok) setAdd({ ...add, name: '', last4: '' }); }); }}>
            <Field label={t('Name')}><Input required minLength={2} maxLength={80} value={add.name} placeholder={t('e.g. HDFC current account')} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></Field>
            <Field label={t('Kind')}><Select value={add.group} onChange={(e) => setAdd({ ...add, group: e.target.value as BookGroup })} options={BOOK_GROUP_KEYS.map((g) => [g, t(BOOK_GROUPS[g].label)])} /></Field>
            {add.group === 'bank' && <Field label={t('Last 4 digits of the account')}><Input inputMode="numeric" pattern="\d{4}" value={add.last4} onChange={(e) => setAdd({ ...add, last4: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></Field>}
            <div className="self-end"><Button type="submit">{t('Add the account')}</Button></div>
          </form>
        )}
      </Card>
      <Card title={t('Where money of each kind goes')}>
        <p className="m-0 mb-3 text-sm text-muted">{t('A payment that is found on a bank statement goes into that account by itself, whatever is chosen here. Changes also apply to earlier papers of open years.')} {t('What you pay yourself by card or online leaves the account for bank transfers.')}</p>
        <div className={two}>{BOOK_MODES.map((m) => <Field key={m} label={t(MODES[m])}><AccountSelect accounts={home.accounts} allow={(a) => a.money} disabled={!can} value={home.modes[m]} onChange={(v) => { if (v) void save({ modes: { [m]: v } }); }} /></Field>)}</div>
      </Card>
      <Card title={t('Expense categories')}>
        <p className="m-0 mb-3 text-sm text-muted">{t('Each category is an account of its own. Put one elsewhere when it is no cost, e.g. a loan instalment or salaries that are already in the payroll.')}</p>
        <div className={two}>{home.categories.map((c) => <Field key={c.id} label={c.name}><AccountSelect accounts={home.accounts} allow={(a) => !a.money && a.code !== 'earlier' && a.code !== 'stock' && (!a.code.startsWith('cat:') || a.code === categoryCode(c.id))} disabled={!can} value={c.account} onChange={(v) => { if (v) void save({ categories: { [c.id]: v } }); }} /></Field>)}</div>
        <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" disabled={!can} checked={home.payroll} onChange={(e) => void save({ payroll: e.target.checked })} />{t('Take salaries from the payroll of UBOS')}</label>
      </Card>
      <YearsCard home={home} reload={reload} />
    </div>
  );
}
