'use client';

import { API_URL, api, session } from '@/lib/api';

export interface Fix { lat: number; lng: number; accuracyM: number }

/** The phone's location now, or null (no permission, no signal, or a desktop without location). */
export function getFix(timeoutMs = 15_000): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

const QUEUE = 'ubos.field.queue';
/** Sends a location fix; fixes that could not be sent (no network) are kept and sent with the next one. */
export async function sendFix(f: Fix) {
  const kept: (Fix & { at: string })[] = JSON.parse(localStorage.getItem(QUEUE) ?? '[]');
  const points = [...kept, { ...f, at: new Date().toISOString() }].slice(-100);
  try {
    await api('/api/v1/field/ping', { method: 'POST', body: { points } });
    localStorage.removeItem(QUEUE);
  } catch (e) {
    // 409 = no longer on duty: drop the queue, nothing should be recorded.
    if (e && typeof e === 'object' && 'status' in e && (e as { status: number }).status === 409) localStorage.removeItem(QUEUE);
    else localStorage.setItem(QUEUE, JSON.stringify(points));
  }
}

function headers(extra: Record<string, string> = {}) {
  const s = session.get();
  return { 'X-UBOS-CSRF': '1', ...(s?.tenant ? { 'X-Tenant': s.tenant } : {}), ...(s?.workspaceId ? { 'X-Workspace': s.workspaceId } : {}), ...extra };
}

/** Uploads a recorded voice note to a visit. */
export async function putVoice(visitId: string, blob: Blob, seconds: number) {
  const r = await fetch(`${API_URL}/api/v1/field/visits/${visitId}/voice?sec=${Math.round(seconds)}`, { method: 'PUT', credentials: 'include', headers: headers({ 'Content-Type': blob.type || 'audio/webm' }), body: blob });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? 'The voice note could not be saved');
}

/** A playable address for a visit's voice note (fetched with the sign-in, freed by the caller). */
export async function voiceUrl(visitId: string) {
  const r = await fetch(`${API_URL}/api/v1/field/visits/${visitId}/voice`, { credentials: 'include', headers: headers() });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? 'Voice note not available');
  return URL.createObjectURL(await r.blob());
}

export const km = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })} km`;
export const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`);
export const PLACE: Record<string, { label: string; tone: string }> = {
  at_place: { label: 'At the place', tone: 'ok' }, away: { label: 'Away from the place', tone: 'warn' },
  no_place: { label: 'Place not saved', tone: 'grey' }, no_location: { label: 'No location', tone: 'bad' },
};
