/** Journey analytics helpers (7.8): duration text and the layout of the stage-flow chart. Calculations only. */

/** 0.5 → "30 min", 5 → "5 h", 50 → "2.1 days". */
export function durationText(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

export interface FlowNode { step: number; stageId: string; count: number }
export interface FlowLink { step: number; from: string; to: string; count: number }
export interface PlacedNode extends FlowNode { x: number; y: number; h: number }
export interface PlacedLink extends FlowLink { path: string; width: number }

/**
 * Columns = steps, one bar per stage in each column (height ∝ leads), links between columns as curved bands
 * (width ∝ leads). Stages keep the pipeline order top to bottom so the same stage sits in the same place.
 */
export function flowLayout(nodes: FlowNode[], links: FlowLink[], order: Map<string, number>, width: number, height: number, nodeW = 14, gap = 10) {
  const steps = Math.max(1, ...nodes.map((n) => n.step + 1));
  const colX = (s: number) => (steps === 1 ? 0 : (s * (width - nodeW)) / (steps - 1));
  const maxTotal = Math.max(1, ...Array.from({ length: steps }, (_, s) => nodes.filter((n) => n.step === s).reduce((a, n) => a + n.count, 0)));
  const maxNodes = Math.max(1, ...Array.from({ length: steps }, (_, s) => nodes.filter((n) => n.step === s).length));
  const k = Math.max(0.0001, (height - gap * (maxNodes - 1)) / maxTotal);
  const placed: PlacedNode[] = [];
  for (let s = 0; s < steps; s++) {
    let y = 0;
    for (const n of nodes.filter((x) => x.step === s).sort((a, b) => (order.get(a.stageId) ?? 0) - (order.get(b.stageId) ?? 0))) {
      const h = Math.max(2, n.count * k);
      placed.push({ ...n, x: colX(s), y, h });
      y += h + gap;
    }
  }
  const at = new Map(placed.map((n) => [`${n.step}|${n.stageId}`, { ...n, outY: n.y, inY: n.y }]));
  const out: PlacedLink[] = [];
  for (const l of links.slice().sort((a, b) => a.step - b.step || (order.get(a.to) ?? 0) - (order.get(b.to) ?? 0))) {
    const a = at.get(`${l.step}|${l.from}`), b = at.get(`${l.step + 1}|${l.to}`);
    if (!a || !b) continue;
    const w = Math.max(1, l.count * k);
    const y0 = a.outY + w / 2, y1 = b.inY + w / 2;
    a.outY += w; b.inY += w;
    const x0 = a.x + nodeW, x1 = b.x, mx = (x0 + x1) / 2;
    out.push({ ...l, width: w, path: `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}` });
  }
  return { nodes: placed, links: out, nodeW };
}
