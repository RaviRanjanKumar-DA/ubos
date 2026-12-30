'use client';

import { useEffect, useRef, useState } from 'react';
import { t } from '@/lib/i18n';

interface Detector { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type WithDetector = { BarcodeDetector?: new (o?: { formats: string[] }) => Detector };
/** Chrome and Edge on Android read barcodes by themselves; elsewhere the button is not shown. */
export const canScan = () => typeof window !== 'undefined' && !!(window as unknown as WithDetector).BarcodeDetector && !!navigator.mediaDevices;

/** The phone's camera as a scanner. The same code is taken again only after a short pause. */
export function CameraScan({ onFound }: { onFound: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null), found = useRef(onFound), [err, setErr] = useState('');
  useEffect(() => { found.current = onFound; });
  useEffect(() => {
    let on = true, stream: MediaStream | null = null, id: ReturnType<typeof setTimeout>, last = { code: '', at: 0 };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const v = video.current;
        if (!on || !v) return stream.getTracks().forEach((x) => x.stop());
        v.srcObject = stream; await v.play();
        const det = new (window as unknown as Required<WithDetector>).BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
        const look = async () => {
          const code = (await det.detect(v).catch(() => []))[0]?.rawValue;
          if (code && (code !== last.code || Date.now() - last.at > 1800)) { last = { code, at: Date.now() }; navigator.vibrate?.(60); found.current(code); }
          if (on) id = setTimeout(look, 200);
        };
        look();
      } catch { setErr(t('The camera could not be opened. Please allow it in the browser.')); }
    })();
    return () => { on = false; clearTimeout(id); stream?.getTracks().forEach((x) => x.stop()); };
  }, []);
  return err ? <p role="alert" className="m-0 text-sm text-bad">{err}</p> : <video ref={video} muted playsInline className="max-h-52 w-full rounded-lg bg-black object-cover" aria-label={t('Camera')} />;
}
