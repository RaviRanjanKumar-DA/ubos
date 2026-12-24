import type { PrintedTaxDocs } from '@/lib/tax-docs';

/** The e-invoice number with the portal's QR code, and the e-way bill number, on a printed bill or note. */
export function TaxDocsPrint({ v }: { v: PrintedTaxDocs }) {
  const e = v.eInvoice, w = v.ewayBill;
  if (!e && !w) return null;
  return (
    <div className="small mt-3 flex items-start justify-between gap-4">
      <div className="min-w-0 break-all">
        {e && <div><b>IRN:</b> {e.irn}</div>}
        {e?.ackNo && <div><b>Ack. No.:</b> {e.ackNo}{e.ackAt && <> <b>Ack. date:</b> {e.ackAt}</>}</div>}
        {w && <div><b>E-way bill:</b> {w.number}{w.validTo && ` (valid until ${w.validTo.split('-').reverse().join('/')})`}</div>}
      </div>
      {/* A plain picture: the code comes ready from the API. */}
      {e?.qrSvg && <img className="size-40 shrink-0" alt="E-invoice QR code" src={`data:image/svg+xml;utf8,${encodeURIComponent(e.qrSvg)}`} />}
    </div>
  );
}
