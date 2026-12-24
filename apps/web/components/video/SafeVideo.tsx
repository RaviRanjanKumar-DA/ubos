'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { t } from '@/lib/i18n';
import { Watermark } from './Watermark';

type VideoProps = Omit<ComponentProps<'video'>, 'src' | 'title' | 'className'>;
/** iPhones play full screen in their own player, which knows nothing of the frame around the video. */
type PhoneVideo = HTMLVideoElement & { webkitExitFullscreen?: () => void };

/**
 * A class video, our own file or a player of another site (8.17). With a mark the viewer's name moves over it; full screen
 * then takes the whole frame, because the browser's own full screen and floating window would show the video without it.
 */
export function SafeVideo({ kind, src, title, mark, video }: { kind: string; src: string; title: string; mark?: string | null; video?: VideoProps }) {
  const box = useRef<HTMLDivElement>(null), ref = useRef<HTMLVideoElement>(null);
  const [wide, setWide] = useState(false); // fills the window, where a page may not go full screen
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!mark) return;
    const el = ref.current as PhoneVideo | null;
    const changed = () => {
      if (el && document.fullscreenElement === el) { document.exitFullscreen().catch(() => undefined); setWide(true); }
      setFull(!!box.current && document.fullscreenElement === box.current);
    };
    const phone = () => { el?.webkitExitFullscreen?.(); setWide(true); };
    document.addEventListener('fullscreenchange', changed);
    el?.addEventListener('webkitbeginfullscreen', phone);
    return () => { document.removeEventListener('fullscreenchange', changed); el?.removeEventListener('webkitbeginfullscreen', phone); };
  }, [mark]);
  const big = wide || full;
  const toggle = () => {
    if (full) document.exitFullscreen().catch(() => undefined);
    else if (wide) setWide(false);
    else if (box.current?.requestFullscreen) box.current.requestFullscreen().catch(() => setWide(true));
    else setWide(true);
  };
  const size = big ? 'h-full w-full' : 'aspect-video w-full';
  return (
    <div ref={box} className={`overflow-hidden bg-black ${wide ? 'fixed inset-0 z-[100]' : full ? 'relative' : 'relative mb-2.5 rounded-lg'}`}>
      {kind === 'file'
        ? <video {...video} ref={ref} className={`block ${size}`} src={src} title={title} controls autoPlay playsInline controlsList={`nodownload noremoteplayback${mark ? ' nofullscreen' : ''}`} disablePictureInPicture={!!mark} disableRemotePlayback={!!mark} onContextMenu={(e) => e.preventDefault()} />
        : <iframe className={`block border-0 ${size}`} src={src} title={title} allow={mark ? 'autoplay' : 'autoplay; fullscreen; picture-in-picture'} allowFullScreen={!mark} />}
      {mark && <Watermark box={box} text={mark} />}
      {mark && <button type="button" onClick={toggle} className="absolute top-2 right-2 z-20 cursor-pointer rounded-md border-0 bg-black/60 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white">{big ? t('Leave full screen') : t('Full screen')}</button>}
    </div>
  );
}
