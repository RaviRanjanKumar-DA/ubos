'use client';

import { Badge, Button, Card, Stat, StatRow } from '@/components/ui';
import { accountName, amount, BOOKS, dayText, yearName, type BooksOpen, type Check, type Report } from '@/lib/books';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { fyStart } from '@ubos/shared';

export type Go = (tab: string, extra?: Record<string, string>) => void;
function words(c: Check): [string, string, string, Record<string, string>?] {
  switch (c.key) {
    case 'opening': return [t('The opening balances are missing: what was in the bank and in cash on the first day.'), t('Enter them'), 'settings'];
    case 'negative': return [t('{account} is below zero ({amount}). An entry is missing, or a payment is in the wrong account.', { account: t(c.name!), amount: amount(c.paise!) }), t('See the entries'), 'ledger'];
    case 'advance': return [t('{amount} came in without a bill. Make the bill, or it stays as money you owe.', { amount: amount(c.paise!) }), t('See the payments'), 'ledger', { account: 'customer_advance' }];
    case 'bank': return [t('{n} lines of the bank statement are waiting.', { n: c.count! }), t('Go on'), 'bank'];
    case 'stock': return [t('You have goods in stock, but their value was not written down for two months. Without it the profit is too low.'), t('Write it down'), 'entries', { new: 'stock' }];
    case 'salaries': return [t('Salaries are in the payroll and also in the expense category “{name}”. If it is the same money, put that category on the account “Salaries to pay”.', { name: c.name! }), t('Settings'), 'settings'];
    case 'close': return [t('The year {year} is over and can be closed.', { year: yearName(c.day!) }), t('Close the year'), 'settings'];
    case 'changed': return [t('Something in the closed year {year} was changed later.', { year: yearName(c.day!) }), t('See what'), 'settings'];
  }
}

export function OverviewTab({ home, go }: { home: BooksOpen; go: Go }) {
  const fy = fyStart(home.today), from = fy < home.startsOn ? home.startsOn : fy;
  const { data: r } = useApi<Report>(`${BOOKS}/report?from=${from}&to=${home.today}`), { data: checks } = useApi<Check[]>(`${BOOKS}/checks`);
  const money = home.accounts.filter((a) => a.money && !a.archived), of = (code: string) => home.accounts.find((a) => a.code === code)?.paise ?? 0;
  return (
    <div className="flex flex-col gap-4">
      {r && (
        <StatRow>
          <Stat label={r.pl.profitPaise < 0 ? t('Loss this year') : t('Profit this year')} value={amount(Math.abs(r.pl.profitPaise))} />
          <Stat label={t('Cash and bank')} value={amount(money.reduce((n, a) => n + a.paise, 0))} />
          <Stat label={t('Customers owe us')} value={amount(of('debtors'))} />
          <Stat label={t('We owe suppliers')} value={amount(-of('suppliers'))} />
        </StatRow>
      )}
      {!!checks?.length && (
        <Card title={t('Look at this first')}>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {checks.map((c, i) => { const [text, button, tab, extra] = words(c); return <li key={i} className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between"><span className="min-w-0">{text}</span><Button size="sm" variant="outline" className="shrink-0 self-start" onClick={() => go(tab, extra)}>{button}</Button></li>; })}
          </ul>
        </Card>
      )}
      {checks?.length === 0 && <Card><Badge tone="ok">{t('In order')}</Badge> <span className="text-sm">{t('Nothing needs a look right now.')}</span></Card>}
      <Card title={t('Where the money is')}>
        <ul className="m-0 flex list-none flex-col p-0">
          {money.map((a) => (
            <li key={a.code} className="border-0 border-t border-solid border-line first:border-t-0">
              <button type="button" className="flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-0 py-2.5 text-left text-sm text-ink [font-family:inherit] hover:underline" onClick={() => go('ledger', { account: a.code })}><span>{accountName(a)}</span><span className={`tabular-nums ${a.paise < 0 ? 'text-bad' : ''}`}>{amount(a.paise)}</span></button>
            </li>
          ))}
        </ul>
      </Card>
      <p className="m-0 text-xs text-muted">{t('The books start on {day}. They are worked out from your papers in UBOS, so a corrected bill corrects the books. Have your accountant check them before anything is filed.', { day: dayText(home.startsOn) })}</p>
    </div>
  );
}
