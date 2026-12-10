'use client';

import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import type * as L from 'leaflet';

export interface MapPin { lat: number; lng: number; label: string; tone?: 'brand' | 'ok' | 'warn' | 'bad' | 'grey'; big?: boolean }
const TONE: Record<string, string> = { brand: '#5b3fd6', ok: '#1f9d55', warn: '#d97706', bad: '#dc2626', grey: '#6b7280' };
// OpenStreetMap tiles are free and need no key; a business can point this at its own tile server.
const TILES = process.env.NEXT_PUBLIC_MAP_TILES ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const INDIA: [number, number] = [22.5, 79];

/** A map with pins and an optional route line; fits everything in view. Leaflet loads only in the browser. */
export function FieldMap({ pins = [], route = [], me, height = 320 }: { pins?: MapPin[]; route?: { lat: number; lng: number }[]; me?: { lat: number; lng: number } | null; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const lib = useRef<typeof L | null>(null);

  useEffect(() => {
    let gone = false;
    import('leaflet').then((mod) => {
      if (gone || !box.current || map.current) return;
      const Lf = (mod.default ?? mod) as typeof L;
      lib.current = Lf;
      map.current = Lf.map(box.current, { zoomControl: true, attributionControl: true }).setView(INDIA, 4);
      Lf.tileLayer(TILES, { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map.current);
      layer.current = Lf.layerGroup().addTo(map.current);
      draw();
    });
    return () => { gone = true; map.current?.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draw = () => {
    const Lf = lib.current, m = map.current, g = layer.current;
    if (!Lf || !m || !g) return;
    g.clearLayers();
    const all: [number, number][] = [];
    if (route.length > 1) {
      const line = route.map((p) => [p.lat, p.lng] as [number, number]);
      Lf.polyline(line, { color: TONE.brand, weight: 4, opacity: 0.75 }).addTo(g);
      Lf.circleMarker(line[0], { radius: 6, color: '#fff', weight: 2, fillColor: TONE.ok, fillOpacity: 1 }).bindTooltip('Start').addTo(g);
      Lf.circleMarker(line[line.length - 1], { radius: 6, color: '#fff', weight: 2, fillColor: TONE.bad, fillOpacity: 1 }).bindTooltip('Last point').addTo(g);
      all.push(...line);
    }
    for (const p of pins) {
      Lf.circleMarker([p.lat, p.lng], { radius: p.big ? 9 : 7, color: '#fff', weight: 2, fillColor: TONE[p.tone ?? 'brand'], fillOpacity: 0.95 }).bindTooltip(p.label).addTo(g);
      all.push([p.lat, p.lng]);
    }
    if (me) {
      Lf.circleMarker([me.lat, me.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).bindTooltip('You are here').addTo(g);
      all.push([me.lat, me.lng]);
    }
    if (all.length === 1) m.setView(all[0], 15);
    else if (all.length > 1) m.fitBounds(Lf.latLngBounds(all), { padding: [28, 28], maxZoom: 16 });
  };
  useEffect(draw); // redraw whenever the pins or route change

  return <div ref={box} className="field-map" style={{ height }} role="region" aria-label="Map" />;
}
