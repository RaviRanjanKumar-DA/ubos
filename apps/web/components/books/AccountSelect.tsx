'use client';

import { accountOptions, type Account } from '@/lib/books';
import { t } from '@/lib/i18n';

/** A list of accounts under the names of their groups. */
export function AccountSelect({ accounts, value, onChange, allow, label, disabled }: { accounts: Account[]; value: string; onChange: (code: string) => void; allow?: (a: Account) => boolean; label?: string; disabled?: boolean }) {
  return (
    <select className="input" value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('Choose an account')}</option>
      {accountOptions(accounts, allow).map((g) => <optgroup key={g.label} label={g.label}>{g.items.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</optgroup>)}
    </select>
  );
}
