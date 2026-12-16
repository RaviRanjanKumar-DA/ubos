'use client';

import { useRef, useState } from 'react';
import { flowLayout, type FlowLink, type FlowNode } from '@/lib/journeys';

/**
 * Stage flow: each column is a step of the journey, each bar a stage (height = leads), bands show where leads went
 * next. Hover a bar or band for the numbers. Won is green, lost is red.
 */
export function JourneyFlow({ nodes, links, names, kinds, order }: { nodes: FlowNode[]; links: FlowLink[]; names: Record<string, string>; kinds: Record<string, 'won' | 'lost' | 'open'>; order: Map<string, number> }) {
  const W = 900, Hh = 320, PAD = 110;
  const lay = flowLayout(nodes, links, order, W - PAD * 2, Hh);
  const [tip, setTip] = useState<string | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  // Won and lost stages use the status colours (with their names beside them); every other stage the brand colour.
  const col = (id: string) => (kinds[id] === 'won' ? 'var(--ok)' : kinds[id] === 'lost' ? 'var(--bad)' : 'var(--brand)');
  const steps = Math.max(1, ...nodes.map((n) => n.step + 1));
  return (
    <div ref={box} className="relative overflow-x-auto" onMouseMove={(e) => { const r = box.current!.getBoundingClientRect(); setPos({ x: e.clientX - r.left, y: e.clientY - r.top }); }}>
      <svg viewBox={`0 0 ${W} ${Hh + 40}`} className="block w-full min-w-[640px]" role="img" aria-label="Where leads go from stage to stage">
        <g transform={`translate(${PAD},26)`}>
          {Array.from({ length: steps }, (_, s) => <text key={s} x={steps === 1 ? 0 : (s * (W - PAD * 2 - lay.nodeW)) / (steps - 1) + lay.nodeW / 2} y={-10} textAnchor="middle" className="fill-muted text-[11px]">Step {s + 1}</text>)}
          {lay.links.map((l, i) => (
            <path key={i} d={l.path} fill="none" stroke={tip?.startsWith(`${names[l.from]} → ${names[l.to]}:`) ? col(l.to) : 'var(--muted)'} strokeOpacity={tip?.startsWith(`${names[l.from]} → ${names[l.to]}:`) ? 0.6 : 0.25} strokeWidth={l.width}
              onMouseEnter={() => setTip(`${names[l.from]} → ${names[l.to]}: ${l.count} leads`)} onMouseLeave={() => setTip(null)} />
          ))}
          {lay.nodes.map((n) => (
            <g key={`${n.step}-${n.stageId}`} onMouseEnter={() => setTip(`Step ${n.step + 1} · ${names[n.stageId] ?? 'Stage'}: ${n.count} leads`)} onMouseLeave={() => setTip(null)}>
              <rect x={n.x} y={n.y} width={lay.nodeW} height={n.h} rx={3} fill={col(n.stageId)} stroke="var(--surface)" strokeWidth={2} />
              {n.h >= 12 && <text x={n.step === 0 ? n.x - 6 : n.x + lay.nodeW + 6} y={n.y + n.h / 2 + 4} textAnchor={n.step === 0 ? 'end' : 'start'} className="fill-[var(--ink)] text-[11px]">{names[n.stageId]} {n.count}</text>}
            </g>
          ))}
        </g>
      </svg>
      {tip && <div className="pointer-events-none absolute z-10 rounded-md bg-black/80 px-2 py-1 text-xs text-white" style={{ left: pos.x + 12, top: pos.y + 12 }}>{tip}</div>}
    </div>
  );
}
