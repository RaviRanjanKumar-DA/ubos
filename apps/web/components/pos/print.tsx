'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const PAGE: Record<string, string> = { '58': '@page { size: 58mm auto; margin: 0 }', '80': '@page { size: 80mm auto; margin: 0 }', a4: '@page { size: A4; margin: 12mm }' };

/**
 * Prints one piece of the page and nothing around it. Works with any printer the device knows, thermal ones too;
 * `paper` is 58, 80, a4 or a page rule of its own (labels).
 */
export function usePrint(): { print: (what: ReactNode, paper: string) => void; area: ReactNode } {
  const [job, setJob] = useState<{ what: ReactNode; paper: string; n: number } | null>(null);
  useEffect(() => {
    if (!job) return;
    const id = setTimeout(() => window.print(), 60); // after the browser has laid it out
    return () => clearTimeout(id);
  }, [job]);
  const area = job && createPortal(
    <div id="print-only">
      <style>{`${PAGE[job.paper] ?? job.paper} @media screen { #print-only { display: none } } @media print { body > *:not(#print-only) { display: none !important } html, body { background: #fff !important; height: auto !important } #print-only { color: #000; background: #fff } }`}</style>
      {job.what}
    </div>, document.body);
  return { print: (what, paper) => setJob((j) => ({ what, paper, n: (j?.n ?? 0) + 1 })), area };
}
