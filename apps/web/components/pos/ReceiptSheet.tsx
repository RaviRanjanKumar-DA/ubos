import { GST_STATES } from '@ubos/shared';
import { rs, type Receipt } from '@/lib/pos';
import { t } from '@/lib/i18n';

const num = (paise: number) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer' };
const Row = ({ a, b, bold }: { a: React.ReactNode; b: React.ReactNode; bold?: boolean }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: bold ? 700 : 400 }}><span>{a}</span><span style={{ whiteSpace: 'nowrap' }}>{b}</span></div>;
const day = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const Line = () => <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />;

/** The bill as it leaves the printer: 58 mm, 80 mm or a sheet. Everything a GST bill needs is on it. */
export function ReceiptSheet({ r, copy = false }: { r: Receipt; copy?: boolean }) {
  const gst = !!r.seller.gstin, tax = r.byRate.reduce((n, x) => n + x.cgstPaise + x.sgstPaise + x.igstPaise, 0), narrow = r.counter.paper !== 'a4', state = r.seller.gstin?.slice(0, 2);
  return (
    <div style={{ width: r.counter.paper === '58' ? '48mm' : narrow ? '72mm' : '100%', margin: '0 auto', padding: narrow ? '3mm 0 8mm' : 0, fontFamily: 'ui-monospace, Menlo, Consolas, "Noto Sans Mono", monospace', fontSize: r.counter.paper === '58' ? 10 : 12, lineHeight: 1.35, color: '#000', background: '#fff', overflowWrap: 'anywhere' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '1.35em', fontWeight: 700 }}>{r.seller.legalName}</div>
        <div style={{ whiteSpace: 'pre-wrap' }}>{r.seller.address}</div>
        {r.seller.phone && <div>{r.seller.phone}</div>}
        {gst && <div>GSTIN {r.seller.gstin}</div>}
        <div style={{ fontWeight: 700, marginTop: 4 }}>{gst ? (tax ? 'TAX INVOICE' : 'BILL OF SUPPLY') : 'BILL'}{copy ? ' (COPY)' : ''}</div>
      </div>
      <Line />
      <Row a={r.number} b={day(r.soldAt)} bold />
      <Row a={r.counter.name} b={r.cashier} />
      {r.customer && <><div>{r.customer.name}{r.customer.mobile ? ` · ${r.customer.mobile}` : ''}</div>{r.customer.gstin && <div>GSTIN {r.customer.gstin}</div>}{r.customer.address && <div>{r.customer.address}</div>}</>}
      {r.customer?.gstin && state && <div>Place of supply {state}-{GST_STATES[state]}</div>}
      <Line />
      {r.lines.map((l, i) => (
        <div key={i} style={{ marginBottom: 3 }}>
          <div>{l.name}{l.hsnSac ? ` (${l.hsnSac})` : ''}</div>
          <Row a={`  ${l.qty} × ${num(l.unitPaise)}`} b={num(l.qty * l.unitPaise)} />
          {!!l.offPaise && <Row a="  Discount" b={`-${num(l.offPaise)}`} />}
          {!!l.serials.length && <div>  S/N {l.serials.join(', ')}</div>}
        </div>
      ))}
      <Line />
      {r.offPaise - r.lines.reduce((n, l) => n + l.offPaise, 0) > 0 && <Row a="Discount on the bill" b={`-${num(r.offPaise - r.lines.reduce((n, l) => n + l.offPaise, 0))}`} />}
      {!!r.roundOffPaise && Math.abs(r.roundOffPaise) > 2 && <Row a="Rounding" b={num(r.roundOffPaise)} />}
      <div style={{ fontSize: '1.4em' }}><Row a="TOTAL" b={`₹${num(r.totalPaise)}`} bold /></div>
      {r.offPaise > 0 && <div>You saved ₹{num(r.offPaise)}</div>}
      {r.paid.map((p) => <Row key={p.mode} a={MODE[p.mode]} b={num(p.mode === 'cash' ? p.amountPaise + r.changePaise : p.amountPaise)} />)}
      {r.changePaise > 0 && <Row a="Change" b={num(r.changePaise)} />}
      {r.duePaise > 0 && <Row a="Still to pay" b={num(r.duePaise)} bold />}
      {gst && tax > 0 && (
        <>
          <Line />
          <div>GST included in the prices</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92em' }}>
            <thead><tr>{['GST', 'Value', 'CGST', 'SGST'].map((h, i) => <th key={h} style={{ textAlign: i ? 'right' : 'left', fontWeight: 400 }}>{h}</th>)}</tr></thead>
            <tbody>{r.byRate.map((x) => <tr key={x.gstBp}><td>{x.gstBp / 100}%</td><td style={{ textAlign: 'right' }}>{num(x.taxablePaise)}</td><td style={{ textAlign: 'right' }}>{num(x.cgstPaise)}</td><td style={{ textAlign: 'right' }}>{num(x.sgstPaise)}</td></tr>)}</tbody>
          </table>
        </>
      )}
      <Line />
      <div style={{ textAlign: 'center', whiteSpace: 'pre-wrap' }}>{r.counter.footer || 'Thank you. Please come again.'}</div>
    </div>
  );
}

/** The same on the screen. */
export const ReceiptView = ({ r }: { r: Receipt }) => <div className="overflow-x-auto rounded-md border border-border bg-white p-3" aria-label={t('Bill')}><ReceiptSheet r={{ ...r, counter: { ...r.counter, paper: r.counter.paper === 'a4' ? '80' : r.counter.paper } }} /><span className="sr-only">{rs(r.totalPaise)}</span></div>;
