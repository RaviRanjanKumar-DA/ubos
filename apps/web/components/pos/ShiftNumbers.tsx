import { POS_MODES, type PosMode } from '@ubos/shared';
import { rs, when, type ShiftReport } from '@/lib/pos';
import { t } from '@/lib/i18n';

/** The rows of a shift, for the screen and for the printer. */
export function shiftRows(r: ShiftReport): [string, string, boolean?][] {
  const modes = Object.keys(POS_MODES) as PosMode[];
  return [
    [t('Bills'), String(r.bills)], [t('Sold for'), rs(r.billedPaise), true],
    ...modes.filter((m) => r.taken[m]).map((m): [string, string] => [t(POS_MODES[m]), rs(r.taken[m])]),
    ...(r.laterPaise ? [[t('To be paid later'), rs(r.laterPaise)] as [string, string]] : []),
    ...(r.returns ? [[t('Goods taken back ({n})', { n: r.returns }), `−${rs(r.returnedPaise)}`] as [string, string]] : []),
    [t('Cash at the start'), rs(r.openingPaise)],
    ...(r.taken.cash ? [[t('Cash from sales'), rs(r.taken.cash)] as [string, string]] : []), ...(r.paidBack.cash ? [[t('Cash paid back'), `−${rs(r.paidBack.cash)}`] as [string, string]] : []),
    ...(r.inPaise ? [[t('Cash put in'), rs(r.inPaise)] as [string, string]] : []), ...(r.outPaise ? [[t('Cash taken out'), `−${rs(r.outPaise)}`] as [string, string]] : []),
    [t('Should be in the drawer'), rs(r.drawerPaise), true],
    ...(r.countedPaise !== null ? [[t('Counted'), rs(r.countedPaise)] as [string, string], [r.countedPaise >= r.drawerPaise ? t('Too much') : t('Too little'), rs(Math.abs(r.countedPaise - r.drawerPaise)), true] as [string, string, boolean]] : []),
  ];
}
export function ShiftNumbers({ r }: { r: ShiftReport }) {
  return <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">{shiftRows(r).map(([a, b, strong], i) => <div key={i} className={`contents ${strong ? 'font-bold' : ''}`}><dt>{a}</dt><dd className="m-0 text-right">{b}</dd></div>)}</dl>;
}
/** On the receipt printer. */
export function ShiftSheet({ r }: { r: ShiftReport }) {
  return (
    <div style={{ width: r.counter.paper === '58' ? '48mm' : '72mm', margin: '0 auto', padding: '3mm 0 8mm', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: r.counter.paper === '58' ? 10 : 12, lineHeight: 1.4 }}>
      <b>{r.counter.name}</b><div>{when(r.openedAt)} {r.openedBy}</div>{r.closedAt && <div>{when(r.closedAt)} {r.closedBy}</div>}<div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />
      {shiftRows(r).map(([a, b, strong], i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: strong ? 700 : 400 }}><span>{a}</span><span>{b}</span></div>)}
      {r.moves.map((m) => <div key={m.id}>{m.kind === 'in' ? '+' : '−'}{rs(m.amountPaise)} {m.reason}</div>)}{r.note && <div>{r.note}</div>}
    </div>
  );
}
