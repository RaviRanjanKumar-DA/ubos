/** Heatmap colour for 0–1 heat: blue (few) → green → yellow → red (most), with more opacity when hotter. */
export function heatColor(heat: number): string {
  const h = Math.max(0, Math.min(1, heat));
  const hue = Math.round(240 - 240 * h);
  return `hsla(${hue}, 90%, 50%, ${(0.35 + 0.5 * h).toFixed(2)})`;
}
