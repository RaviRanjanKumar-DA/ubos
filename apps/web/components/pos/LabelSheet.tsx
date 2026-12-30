import { barcodeBars, barRuns } from '@ubos/shared';
import { rs } from '@/lib/pos';

export interface LabelProduct { id: string; name: string; code: string | null; barcode: string | null; hsnSac: string | null; category: string | null; pricePaise: number; mrpShelfPaise: number; gstBp: number }
export interface LabelSize { key: string; name: string; w: number; h: number; page: string; perPage: number; cols: number }
/** Widths in millimetres. Rolls print one label per page; sheets are the ones sold everywhere for A4 printers. */
export const LABEL_SIZES: LabelSize[] = [
  { key: 'r50', name: 'Label roll 50 × 25 mm', w: 50, h: 25, page: '@page { size: 50mm 25mm; margin: 0 }', perPage: 1, cols: 1 },
  { key: 'r38', name: 'Label roll 38 × 25 mm', w: 38, h: 25, page: '@page { size: 38mm 25mm; margin: 0 }', perPage: 1, cols: 1 },
  { key: 'r100', name: 'Label roll 100 × 50 mm', w: 100, h: 50, page: '@page { size: 100mm 50mm; margin: 0 }', perPage: 1, cols: 1 },
  { key: 'a65', name: 'A4 sheet, 65 labels (38 × 21 mm)', w: 38.1, h: 21.2, page: '@page { size: A4; margin: 10.7mm 4.7mm }', perPage: 65, cols: 5 },
  { key: 'a40', name: 'A4 sheet, 40 labels (48 × 25 mm)', w: 48.5, h: 25.4, page: '@page { size: A4; margin: 21.5mm 8mm }', perPage: 40, cols: 4 },
  { key: 'a24', name: 'A4 sheet, 24 labels (64 × 34 mm)', w: 64, h: 34, page: '@page { size: A4; margin: 12.5mm 9mm }', perPage: 24, cols: 3 },
];

/** Black bars as one path; sharp on every printer because it is not a picture. */
export function Bars({ code, height = '9mm' }: { code: string; height?: string }) {
  const bars = barcodeBars(code);
  return <svg role="img" aria-label={code} viewBox={`-10 0 ${bars.length + 20} 40`} preserveAspectRatio="none" shapeRendering="crispEdges" style={{ width: '100%', height, display: 'block' }}><path fill="#000" d={barRuns(bars).map(([x, w]) => `M${x} 0h${w}v40h-${w}z`).join('')} /></svg>;
}

export function Label({ p, size, shop, price }: { p: LabelProduct; size: LabelSize; shop: string; price: boolean }) {
  const small = size.h < 24, font = size.h >= 45 ? 14 : size.h >= 30 ? 9 : small ? 6.5 : 7.5;
  return (
    <div style={{ width: `${size.w}mm`, height: `${size.h}mm`, boxSizing: 'border-box', padding: '1mm 1.5mm', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', textAlign: 'center', fontFamily: 'Arial, "Noto Sans Devanagari", sans-serif', fontSize: `${font}pt`, lineHeight: 1.15, color: '#000', background: '#fff', breakInside: 'avoid' }}>
      {shop && !small && <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shop}</div>}
      <div style={{ fontWeight: 700, display: '-webkit-box', WebkitLineClamp: small ? 1 : 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{p.name}</div>
      <div><Bars code={p.barcode!} height={`${Math.round(size.h * (size.h < 30 ? 0.27 : 0.32))}mm`} /><div style={{ letterSpacing: '0.08em' }}>{p.barcode}</div></div>
      {price && <div style={{ fontSize: '1.25em', fontWeight: 700 }}>{p.mrpShelfPaise > p.pricePaise && <s style={{ fontWeight: 400, marginRight: 4 }}>{rs(p.mrpShelfPaise)}</s>}{rs(p.pricePaise)}</div>}
    </div>
  );
}
/** Every label as often as asked for; `skip` places that are used already on the first sheet stay empty. */
export function LabelSheet({ list, size, shop, price, skip }: { list: { p: LabelProduct; n: number }[]; size: LabelSize; shop: string; price: boolean; skip: number }) {
  const all: (LabelProduct | null)[] = [...Array.from({ length: size.perPage > 1 ? skip : 0 }, () => null), ...list.flatMap(({ p, n }) => Array.from({ length: n }, () => p))], pages: (LabelProduct | null)[][] = [];
  for (let i = 0; i < all.length; i += size.perPage) pages.push(all.slice(i, i + size.perPage));
  return <>{pages.map((page, i) => <div key={i} style={{ display: 'grid', gridTemplateColumns: `repeat(${size.cols}, ${size.w}mm)`, gap: 0, justifyContent: 'space-between', breakAfter: i < pages.length - 1 ? 'page' : 'auto' }}>{page.map((p, k) => (p ? <Label key={k} p={p} size={size} shop={shop} price={price} /> : <div key={k} style={{ height: `${size.h}mm` }} />))}</div>)}</>;
}
