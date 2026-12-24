export interface PrintedLot { name: string; code: string; expiresOn: string | null; qty: number }

/** Batch and serial numbers of the goods sent for this bill. */
export function LotsPrint({ lots }: { lots: PrintedLot[] }) {
  if (!lots.length) return null;
  return (
    <div className="small mt-3">
      <b>Batch and serial numbers</b>
      {[...new Set(lots.map((l) => l.name))].map((name) => <div key={name}>{name}: {lots.filter((l) => l.name === name).map((l) => `${l.code}${l.qty > 1 ? ` × ${l.qty}` : ''}${l.expiresOn ? ` (exp. ${l.expiresOn.split('-').reverse().join('/')})` : ''}`).join(', ')}</div>)}
    </div>
  );
}
