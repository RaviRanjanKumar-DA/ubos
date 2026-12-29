import Link from 'next/link';
import type { GstReport } from '@/lib/gst-returns';
import { Card } from '@/components/ui';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';

const Bills = ({ list }: { list: { id: string; number: string }[] }) => (
  <span className="text-sm">{list.slice(0, 8).map((d, i) => <span key={d.number}>{i > 0 && ', '}<Link href={`/app/invoices/${d.id}`}>{d.number}</Link></span>)}{list.length > 8 && ` ${t('and {n} more', { n: list.length - 8 })}`}</span>
);

/** What has to be put right, or at least known, before the returns are filed. */
export function CheckFirst({ r }: { r: GstReport }) {
  const i = r.issues, w = r.watch;
  const rows: [string, React.ReactNode][] = [];
  if (!r.complete) rows.push([t('Other business lines bill with this GSTIN too, and you cannot see them. These figures are not the whole return.'), null]);
  if (i.NO_HSN) rows.push([t('HSN or SAC code missing. The portal does not take the return without it, and these lines are not in the HSN part of the file.'), <Bills key="a" list={i.NO_HSN} />]);
  if (i.SHORT_HSN) rows.push([t('HSN or SAC code too short for your turnover.'), <Bills key="b" list={i.SHORT_HSN} />]);
  if (i.LONG_NUMBER) rows.push([t('Bill number longer than 16 characters.'), <Bills key="c" list={i.LONG_NUMBER} />]);
  if (i.EXPORT) rows.push([t('Bills in another currency are taken as exports without tax. Add the shipping bill on the portal if goods left India.'), <Bills key="d" list={i.EXPORT} />]);
  if (w.amend.length) rows.push([t('Cancelled after their return was filed. Correct that return on the portal (amendment).'), <Bills key="e" list={w.amend} />]);
  if (w.lateBills) rows.push([t('Purchase bills of earlier periods entered after those returns were filed: {n}. Their GST of {amount} is not in the figures below; claim it in this return.', { n: w.lateBills.count, amount: inr(w.lateBills.taxPaise, 2) }), null]);
  if (w.unpaid180) rows.push([t('Purchase bills unpaid for more than 180 days: {n}. Credit of {amount} has to be reversed until they are paid.', { n: w.unpaid180.count, amount: inr(w.unpaid180.taxPaise, 2) }), null]);
  if (w.expenseGstPaise) rows.push([t('GST of {amount} on expenses is not in the credit below. Enter it as a purchase bill with the GSTIN to claim it.', { amount: inr(w.expenseGstPaise, 2) }), null]);
  if (!rows.length) return null;
  return (
    <Card title={t('Look at this first')}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">{rows.map(([text, bills]) => <li key={text} className="border-0 border-l-4 border-solid border-warn pl-3"><div className="text-sm">{text}</div>{bills}</li>)}</ul>
    </Card>
  );
}
