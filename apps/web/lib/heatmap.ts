/**
 * Landing page heatmap recorder (slice 7.1), used by the public page. Clicks are kept per block as thousandths of the
 * block's box, plus the deepest block seen; both go to the API in small batches with navigator.sendBeacon.
 * Nothing personal is recorded: no text, no form values, no mouse trail.
 */
import { API_URL } from '@/lib/api';

const VISITOR_KEY = 'ubos_lp_v';

/** A random id kept in this browser so a reload shows the same test version (no cookie, nothing personal). */
export function visitorId(): string | null {
  try {
    let v = localStorage.getItem(VISITOR_KEY);
    if (!v || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      v = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(VISITOR_KEY, v);
    }
    return v;
  } catch { return null; }
}

/** Position of a click inside a block, in thousandths (0–1000) of its width and height. */
export function relativeClick(rect: { left: number; top: number; width: number; height: number }, x: number, y: number) {
  const clamp = (n: number) => Math.max(0, Math.min(1000, Math.round(n)));
  return { rx: clamp(((x - rect.left) / Math.max(1, rect.width)) * 1000), ry: clamp(((y - rect.top) / Math.max(1, rect.height)) * 1000) };
}

/** Starts recording on the page root; returns a stop function. Blocks are elements with data-lp-block="<index>". */
export function startHeatmap(root: HTMLElement, org: string, slug: string, vt: string): () => void {
  const url = `${API_URL}/public/lp/${encodeURIComponent(org)}/${encodeURIComponent(slug)}/beacon`;
  const mobile = window.matchMedia('(max-width: 640px)').matches;
  let clicks: { block: number; rx: number; ry: number }[] = [];
  let depth = -1;
  let depthSent = false;
  const flush = (final: boolean) => {
    if (!clicks.length && !(final && depth >= 0 && !depthSent)) return;
    const body: Record<string, unknown> = { vt, mobile, clicks: clicks.slice(0, 25) };
    if (final && depth >= 0 && !depthSent) { body.depth = depth; depthSent = true; }
    clicks = clicks.slice(25);
    const data = JSON.stringify(body);
    if (!navigator.sendBeacon?.(url, new Blob([data], { type: 'text/plain' }))) fetch(url, { method: 'POST', body: data, headers: { 'Content-Type': 'text/plain' }, keepalive: true, credentials: 'omit' }).catch(() => undefined);
  };
  const onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-lp-block]');
    if (!el) return;
    clicks.push({ block: Number(el.dataset.lpBlock), ...relativeClick(el.getBoundingClientRect(), e.clientX, e.clientY) });
    if (clicks.length >= 20) flush(false);
  };
  const seen = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) depth = Math.max(depth, Number((en.target as HTMLElement).dataset.lpBlock));
  }, { threshold: 0.3 });
  root.querySelectorAll<HTMLElement>('[data-lp-block]').forEach((el) => seen.observe(el));
  const onHide = () => { if (document.visibilityState === 'hidden') flush(true); };
  const onLeave = () => flush(true);
  root.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  const timer = window.setInterval(() => flush(false), 15_000);
  return () => { flush(true); seen.disconnect(); root.removeEventListener('click', onClick); document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onLeave); window.clearInterval(timer); };
}
