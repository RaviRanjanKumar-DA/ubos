// Slice 8.32: barcodes for products. Drawn by UBOS itself, so labels can be printed without the internet.

/** The last digit of an EAN or UPC number, worked out from the digits before it. */
export function eanCheck(digits: string) {
  const sum = [...digits].reverse().reduce((n, d, i) => n + Number(d) * (i % 2 ? 1 : 3), 0);
  return String((10 - (sum % 10)) % 10);
}
export const isEan13 = (code: string) => /^\d{13}$/.test(code) && eanCheck(code.slice(0, 12)) === code[12];

/** A barcode as it is saved: no spaces around it. Null when it cannot be printed or scanned. */
export function cleanBarcode(raw: string): string | null {
  const c = raw.trim();
  return /^[\x21-\x7e]{3,40}$/.test(c) ? c : null;
}

/** GS1 keeps the numbers that begin with 20 to 29 for use inside a shop, so they never meet the code of a real brand. */
export function shopBarcode(n: number) {
  const body = `20${String(n).padStart(10, '0')}`;
  return body + eanCheck(body);
}
/** The number inside a code made by shopBarcode, or null for any other code. */
export const shopBarcodeNumber = (code: string) => (code.startsWith('20') && isEan13(code) ? Number(code.slice(2, 12)) : null);

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const flip = (s: string) => s.replace(/[01]/g, (b) => (b === '1' ? '0' : '1'));
const back = (s: string) => [...s].reverse().join('');
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function ean13(code: string) {
  const d = [...code].map(Number), left = d.slice(1, 7).map((x, i) => (PARITY[d[0]][i] === 'L' ? L[x] : back(flip(L[x])))).join('');
  return `101${left}01010${d.slice(7).map((x) => flip(L[x])).join('')}101`;
}

// The widths of bar, space, bar … of every Code 128 sign; 104 = start B, 105 = start C, 106 = stop.
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');

function code128(text: string) {
  const digits = /^\d+$/.test(text) && text.length % 2 === 0; // pairs of digits take half the room
  const signs = digits ? [105, ...text.match(/../g)!.map(Number)] : [104, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  const sum = signs.reduce((n, v, i) => n + v * Math.max(1, i), 0) % 103;
  return [...signs, sum, 106].map((v) => [...C128[v]].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')).join('');
}

/** The bars of a code as ones (black) and zeros: EAN-13 when it is one, Code 128 for everything else. */
export const barcodeBars = (code: string) => (isEan13(code) ? ean13(code) : code128(code));

/** The black bars as [start, width], for drawing. */
export function barRuns(bars: string): [number, number][] {
  return [...bars.matchAll(/1+/g)].map((m) => [m.index, m[0].length]);
}
