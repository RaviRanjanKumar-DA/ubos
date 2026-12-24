'use client';

import { useEffect, type RefObject } from 'react';
import { MARK_SECONDS, markSpot } from '@ubos/shared';

/**
 * The viewer's name over a video (8.17). It is written into the frame anew at every move, not kept by React, so taking
 * it out of the page or hiding it does not last.
 */
export function Watermark({ box, text }: { box: RefObject<HTMLElement | null>; text: string }) {
  useEffect(() => {
    let el: HTMLElement | null = null, n = Math.floor(Math.random() * 100);
    const draw = () => {
      const { x, y } = markSpot(n++);
      el?.remove();
      el = document.createElement('span');
      el.setAttribute('aria-hidden', 'true');
      el.className = 'pointer-events-none absolute z-10 max-w-[80%] truncate text-xs font-semibold text-white/50 select-none sm:text-sm';
      el.style.cssText = `left:${x}%;top:${y}%;transform:translateX(-${x}%);text-shadow:0 0 3px rgb(0 0 0 / .8)`;
      el.textContent = text;
      box.current?.append(el);
    };
    draw();
    const id = setInterval(draw, MARK_SECONDS * 1000);
    return () => { clearInterval(id); el?.remove(); };
  }, [box, text]);
  return null;
}
