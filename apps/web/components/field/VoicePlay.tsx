'use client';

import { useEffect, useState } from 'react';
import { voiceUrl } from './net';

/** Loads a visit's voice note only when asked, and frees it afterwards. */
export function VoicePlay({ visitId }: { visitId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  if (src) return <audio src={src} controls autoPlay className="field-audio" />;
  return (
    <>
      <button className="btn sm ghost" onClick={() => voiceUrl(visitId).then(setSrc).catch((e) => setErr(e.message))}>▶ Voice note</button>
      {err && <span className="small" style={{ color: 'var(--bad)' }}>{err}</span>}
    </>
  );
}
