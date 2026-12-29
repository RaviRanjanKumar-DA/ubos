'use client';

import { useMemo } from 'react';
import { create } from 'qrcode';
import { t } from '@/lib/i18n';

/** A QR code drawn on the device, so it works without internet. */
export function UpiQr({ text, size = 176, label = t('UPI QR code') }: { text: string; size?: number; label?: string }) {
  const { d, n } = useMemo(() => {
    const m = create(text, { errorCorrectionLevel: 'M' }).modules;
    let path = '';
    for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.data[y * m.size + x]) path += `M${x + 2} ${y + 2}h1v1h-1z`;
    return { d: path, n: m.size + 4 };
  }, [text]);
  return <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" className="rounded-md bg-white"><path d={d} fill="#000" /></svg>;
}
