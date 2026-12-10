// End-to-end checks for slice 5.12 (field sales): duty on/off with location only while on duty, pings (gap, accuracy,
// offline batches), check-in / check-out with the customer's saved place, new customers from the field, voice notes
// (encrypted, scoped), follow-ups, nearby customers, beat plans (stops kept when edited), team view, routes, the field
// report (JSON and CSV), the system closing forgotten duty, permissions and isolation.
// Usage: npm run verify:field   (freshly seeded test API; needs the ubos_test database for back-dating duty)

import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const TEST_DB = (process.env.DATABASE_URL ?? '').endsWith('/ubos_test');
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf.toString(); }
  return { status: res.status, body: json, buf, headers: res.headers };
}
/** Test database only: back-dates rows so a day's route can be tested without waiting. */
function sql(q) {
  if (!TEST_DB) throw new Error('needs the ubos_test database');
  return execSync(`docker exec -i ubos-postgres-1 psql -U ubos -d ubos_test -tA`, { input: q }).toString().trim();
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const rm2 = await login('rm2@mycompany.local');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const arjunId = (await call('/api/v1/auth/me', { token: rm })).body.user.id;
const managerId = (await call('/api/v1/auth/me', { token: manager })).body.user.id;
const R = { token: rm, workspace: VASTU };
const M = { token: manager, workspace: VASTU };
const stamp = Date.now();
const mob = (n) => `97${String(stamp).slice(-6)}${String(n).padStart(2, '0')}`;
// Around Connaught Place, New Delhi; ~0.009° latitude ≈ 1 km.
const SHOP = { lat: 28.6315, lng: 77.2167 };
const off = (dLatKm, dLngKm = 0) => ({ lat: SHOP.lat + dLatKm * 0.009, lng: SHOP.lng + dLngKm * 0.0102 });
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const mkLead = async (who, n) => (await call('/api/v1/leads', { ...who, method: 'POST', body: { name: `Field Shop ${n} ${stamp}`, mobile: mob(n), customFields: { property_type: 'Office' } } })).body;

try {
  // ── Permissions, duty and pings ──
  const audMe = await call('/api/v1/field/me', { token: auditor, workspace: VASTU });
  const rmMe = await call('/api/v1/field/me', R);
  check('field work needs the field permission (auditor refused, sales executive allowed)', audMe.status === 403 && rmMe.status === 200 && rmMe.body.duty === null, [audMe.status, rmMe.status]);
  const offPing = await call('/api/v1/field/ping', { ...R, method: 'POST', body: SHOP });
  const shop1 = await mkLead(R, 1), shop2 = await mkLead(R, 2), shop3 = await mkLead(R, 3);
  const offCheckIn = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop1.id, ...SHOP } });
  check('no location is recorded and no check-in is allowed while off duty', offPing.status === 409 && offPing.body.code === 'NOT_ON_DUTY' && offCheckIn.status === 409, [offPing.status, offCheckIn.body]);

  const start = await call('/api/v1/field/duty/start', { ...R, method: 'POST', body: { ...off(-3), accuracyM: 20 } });
  const again = await call('/api/v1/field/duty/start', { ...R, method: 'POST', body: {} });
  check('starting duty records the first fix; a second start is refused', start.status === 201 && again.status === 409 && again.body.code === 'ON_DUTY', [start.status, again.body]);
  // Pretend duty started 2 hours ago so a morning's route can be sent as an offline batch.
  sql(`UPDATE "FieldDuty" SET "startedAt" = now() - interval '2 hours' WHERE id = '${start.body.id}'; UPDATE "FieldPing" SET "at" = now() - interval '2 hours' WHERE "dutyId" = '${start.body.id}';`);
  const batch = await call('/api/v1/field/ping', { ...R, method: 'POST', body: { points: [
    { ...off(-2), at: ago(100), accuracyM: 15 }, { ...off(-2.02), at: ago(99.5), accuracyM: 15 }, // second is under the 60 s gap
    { ...off(-1), at: ago(90), accuracyM: 5000 },                                                 // too vague
    { ...off(-1), at: ago(80), accuracyM: 25 }, { ...off(0.2), at: ago(70), accuracyM: 25 },
    { ...off(-1), at: ago(200), accuracyM: 10 },                                                  // before duty began
  ] } });
  const soon = await call('/api/v1/field/ping', { ...R, method: 'POST', body: { ...off(0.2), accuracyM: 10 } });
  const sooner = await call('/api/v1/field/ping', { ...R, method: 'POST', body: { ...off(0.21), accuracyM: 10 } });
  check('pings keep good fixes only: 60 s apart, accurate, inside the duty (offline batches accepted)', batch.status === 200 && batch.body.kept === 3 && soon.body.kept === 1 && sooner.body.kept === 0, [batch.body, soon.body, sooner.body]);

  // ── Visits ──
  const in1 = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop1.id, purpose: 'sales', ...SHOP, accuracyM: 12 } });
  const place1 = await call(`/api/v1/field/places/${shop1.id}`, R);
  check('the first check-in with a good fix saves the customer\'s place', in1.status === 201 && in1.body.placeState === 'no_place' && place1.body?.source === 'visit' && Math.abs(place1.body.lat - SHOP.lat) < 1e-6, [in1.body, place1.body]);
  const twice = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop2.id } });
  const endWhileIn = await call('/api/v1/field/duty/end', { ...R, method: 'POST', body: {} });
  check('one open visit at a time; duty cannot end during a visit', twice.status === 409 && twice.body.code === 'VISIT_OPEN' && endWhileIn.status === 409 && endWhileIn.body.code === 'VISIT_OPEN', [twice.body, endWhileIn.body]);

  // Voice note
  const notAudio = await call(`/api/v1/field/visits/${in1.body.id}/voice`, { ...R, method: 'PUT', raw: Buffer.from('hello'), headers: { 'Content-Type': 'text/plain' } });
  const marker = `VOICE-${stamp}`;
  const audio = Buffer.concat([Buffer.from(marker), Buffer.alloc(4000, 7)]);
  const up = await call(`/api/v1/field/visits/${in1.body.id}/voice?sec=12`, { ...R, method: 'PUT', raw: audio, headers: { 'Content-Type': 'audio/webm' } });
  const otherUp = await call(`/api/v1/field/visits/${in1.body.id}/voice`, { ...M, method: 'PUT', raw: audio, headers: { 'Content-Type': 'audio/webm' } });
  check('voice notes: audio only, by the person who made the visit', notAudio.status === 400 && up.status === 200 && up.body.bytes === audio.length && otherUp.status === 404, [notAudio.status, up.body, otherUp.status]);
  const storeDir = process.env.STORAGE_DIR;
  let plainOnDisk = null;
  if (storeDir) {
    const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
    const files = walk(storeDir).filter((p) => p.includes('field'));
    plainOnDisk = files.some((p) => readFileSync(p).includes(marker));
    check('voice notes are stored encrypted', files.length > 0 && plainOnDisk === false, files.length);
  }
  const playOwn = await call(`/api/v1/field/visits/${in1.body.id}/voice`, R);
  const playMgr = await call(`/api/v1/field/visits/${in1.body.id}/voice`, M);
  const playRm2 = await call(`/api/v1/field/visits/${in1.body.id}/voice`, { token: rm2, workspace: VASTU });
  check('the visit owner and their manager can play the voice note; another sales executive cannot', playOwn.status === 200 && playOwn.buf.equals(audio) && playMgr.status === 200 && playRm2.status !== 200, [playOwn.status, playMgr.status, playRm2.status]);

  const past = await call(`/api/v1/field/visits/${in1.body.id}/check-out`, { ...R, method: 'POST', body: { outcome: 'order', nextFollowUpAt: ago(30) } });
  const out1 = await call(`/api/v1/field/visits/${in1.body.id}/check-out`, { ...R, method: 'POST', body: { outcome: 'order', notes: 'Ordered 10 units', nextFollowUpAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), ...SHOP } });
  const outAgain = await call(`/api/v1/field/visits/${in1.body.id}/check-out`, { ...R, method: 'POST', body: { outcome: 'met' } });
  const fu = sql(`SELECT count(*) FROM "FollowUp" WHERE "leadId" = '${shop1.id}' AND "doneAt" IS NULL`);
  const acts = sql(`SELECT count(*) FROM "LeadActivity" WHERE "leadId" = '${shop1.id}' AND type = 'visit'`);
  check('check-out records the outcome, adds the follow-up and puts the visit on the lead journey', past.status === 400 && out1.status === 200 && outAgain.status === 409 && fu === '1' && acts === '2', [past.status, out1.body, outAgain.status, fu, acts]);

  // A second visit, away from the saved place, then fixed by "save as their place".
  const in2 = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop1.id, purpose: 'collection', ...off(2), accuracyM: 30 } });
  check('a check-in far from the saved place is flagged with the distance', in2.body.placeState === 'away' && in2.body.placeMetres > 1800 && in2.body.placeMetres < 2200, in2.body);
  const move = await call(`/api/v1/field/visits/${in2.body.id}/save-place`, { ...R, method: 'POST' });
  const place2 = await call(`/api/v1/field/places/${shop1.id}`, R);
  check('a field person cannot move a place already saved (so "away" check-ins cannot be hidden)', move.status === 403 && move.body.code === 'PLACE_EXISTS' && Math.abs(place2.body.lat - SHOP.lat) < 1e-6, [move.body, place2.body]);
  await call(`/api/v1/field/visits/${in2.body.id}/check-out`, { ...R, method: 'POST', body: { outcome: 'follow_up' } });

  // New customer met in the field.
  const fresh = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { newLead: { name: `Walk-in Shop ${stamp}`, mobile: mob(9), city: 'Delhi' }, ...off(0.5), accuracyM: 20 } });
  const freshLead = await call(`/api/v1/leads?q=${mob(9)}`, R);
  check('a new customer met in the field becomes a lead and is checked in', fresh.status === 201 && freshLead.body.some?.((l) => l.id === fresh.body.leadId), [fresh.body, freshLead.body]);
  await call(`/api/v1/field/visits/${fresh.body.id}/check-out`, { ...R, method: 'POST', body: { outcome: 'interested' } });
  const bad = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop2.id, newLead: { name: 'X Y', mobile: '9999999999' } } });
  const abcLead = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: '00000000-0000-4000-8000-000000000000' } });
  check('a check-in needs exactly one customer that the person can see', bad.status === 400 && abcLead.status === 404, [bad.status, abcLead.status]);

  // ── Nearby ──
  const rmPut = await call(`/api/v1/field/places/${shop2.id}`, { ...R, method: 'PUT', body: { ...off(0.3), address: 'Near the market' } });
  const mPut = await call(`/api/v1/field/places/${shop2.id}`, { ...M, method: 'PUT', body: { ...off(0.3), address: 'Near the market' } });
  const mgrLead = await mkLead(M, 4);
  await call(`/api/v1/field/places/${mgrLead.id}`, { ...M, method: 'PUT', body: off(0.35) });
  check('setting a place by hand needs the manage permission', rmPut.status === 403 && mPut.status === 200, [rmPut.status, mPut.status]);
  const near = await call(`/api/v1/field/nearby?lat=${off(0.25).lat}&lng=${off(0.25).lng}&km=1`, R);
  const far = await call(`/api/v1/field/nearby?lat=${off(30).lat}&lng=${off(30).lng}&km=2`, R);
  const mNear = await call(`/api/v1/field/nearby?lat=${off(0.25).lat}&lng=${off(0.25).lng}&km=1`, M);
  check('nearby lists customers within the radius, closest first, only those the person can see', near.status === 200 && near.body[0]?.leadId === shop2.id && near.body[0].metres < 100 && !far.body.length && !near.body.some((n) => n.leadId === mgrLead.id) && mNear.body.some((n) => n.leadId === mgrLead.id), [near.body.slice?.(0, 2), far.body.length, mNear.body?.length]);

  // ── Beat plans ──
  const today = new Date(Date.now() + 330 * 60_000).getUTCDay();
  const rmBeat = await call('/api/v1/field/beats', { ...R, method: 'POST', body: { name: 'Mine', assigneeId: arjunId, weekdays: [today], stops: [] } });
  const dup = await call('/api/v1/field/beats', { ...M, method: 'POST', body: { name: 'Dup', assigneeId: arjunId, weekdays: [today], stops: [{ leadId: shop2.id }, { leadId: shop2.id }] } });
  const beat = await call('/api/v1/field/beats', { ...M, method: 'POST', body: { name: `CP beat ${stamp}`, assigneeId: arjunId, weekdays: [today, (today + 3) % 7], stops: [{ leadId: shop2.id, note: 'Ask for payment' }, { leadId: shop3.id }] } });
  check('managers make beat plans (sales executives cannot; a customer cannot be on a beat twice)', rmBeat.status === 403 && dup.status === 400 && beat.status === 201, [rmBeat.status, dup.status, beat.body]);
  const day1 = (await call('/api/v1/field/me', R)).body;
  const stop2 = day1.stops.find((s) => s.leadId === shop2.id);
  check('today\'s beat shows in the field person\'s day with the stop note and place', day1.stops.length === 2 && stop2?.note === 'Ask for payment' && stop2.place?.lat && !stop2.visit, day1.stops);
  const wrongStop = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop3.id, beatStopId: stop2.stopId } });
  const inStop = await call('/api/v1/field/visits', { ...R, method: 'POST', body: { leadId: shop2.id, beatStopId: stop2.stopId, ...off(0.3), accuracyM: 10 } });
  await call(`/api/v1/field/visits/${inStop.body.id}/check-out`, { ...R, method: 'POST', body: { outcome: 'order' } });
  const day2 = (await call('/api/v1/field/me', R)).body;
  check('checking in at a beat stop marks it visited (a stop must match the customer)', wrongStop.status === 400 && inStop.body.placeState === 'at_place' && day2.stops.find((s) => s.leadId === shop2.id)?.visit?.done === true, [wrongStop.status, inStop.body, day2.stops]);
  const edited = await call(`/api/v1/field/beats/${beat.body.id}`, { ...M, method: 'PATCH', body: { name: `CP beat ${stamp}`, assigneeId: arjunId, weekdays: [today], stops: [{ leadId: shop2.id, note: 'Ask for payment' }, { leadId: shop1.id }] } });
  const stops = sql(`SELECT "leadId" || ':' || ("removedAt" IS NULL) FROM "BeatStop" WHERE "beatId" = '${beat.body.id}' ORDER BY "createdAt"`).split('\n');
  const keptId = sql(`SELECT id FROM "BeatStop" WHERE "beatId" = '${beat.body.id}' AND "leadId" = '${shop2.id}'`);
  check('editing a beat keeps existing stops (same id) and marks removed ones instead of deleting', edited.status === 200 && keptId === stop2.stopId && stops.includes(`${shop3.id}:false`) && stops.includes(`${shop1.id}:true`), stops);
  const rmBeats = await call('/api/v1/field/beats', R);
  check('a field person sees their own beat plans', rmBeats.status === 200 && rmBeats.body.some((b) => b.id === beat.body.id), rmBeats.status);

  // ── Team and routes ──
  const team = await call('/api/v1/field/team', M);
  const arjun = team.body.find?.((p) => p.userId === arjunId);
  const rmTeam = await call('/api/v1/field/team', R);
  check('the manager sees who is on duty, km and visits; a sales executive sees only themselves', arjun?.onDuty === true && arjun.visits === 4 && arjun.km > 2 && rmTeam.body.length === 1 && rmTeam.body[0].userId === arjunId, [arjun, rmTeam.body]);
  const route = await call(`/api/v1/field/route?userId=${arjunId}`, M);
  const rmRoute = await call(`/api/v1/field/route?userId=${managerId}`, R);
  check('a day\'s route has the cleaned points and visits; a sales executive cannot open a colleague\'s route', route.status === 200 && route.body.points.length >= 4 && route.body.visits.length === 4 && route.body.km > 2 && rmRoute.status === 403, [route.body.points?.length, route.body.km, rmRoute.status]);

  const end = await call('/api/v1/field/duty/end', { ...R, method: 'POST', body: { ...SHOP, accuracyM: 10 } });
  const afterEnd = await call('/api/v1/field/ping', { ...R, method: 'POST', body: SHOP });
  const stored = sql(`SELECT round(km::numeric,1) || ':' || "endedBy" FROM "FieldDuty" WHERE id = '${start.body.id}'`);
  check('ending duty stores the km and stops recording location', end.status === 200 && end.body.km > 2 && end.body.minutes >= 119 && afterEnd.status === 409 && stored.endsWith(':user'), [end.body, afterEnd.status, stored]);

  // ── Forgotten duty is closed by the system ──
  const mDuty = await call('/api/v1/field/duty/start', { ...M, method: 'POST', body: {} });
  const mVisit = await call('/api/v1/field/visits', { ...M, method: 'POST', body: { leadId: shop3.id } });
  sql(`UPDATE "FieldDuty" SET "startedAt" = now() - interval '15 hours' WHERE id = '${mDuty.body.id}';`);
  await call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  const closed = sql(`SELECT "endedBy" || ':' || ("endedAt" IS NOT NULL) FROM "FieldDuty" WHERE id = '${mDuty.body.id}'`);
  const vClosed = sql(`SELECT ("checkOutAt" IS NOT NULL) FROM "FieldVisit" WHERE id = '${mVisit.body.id}'`);
  check('duty left on for over 14 hours is closed by the system, with its open visit', closed === 'system:true' && vClosed === 't', [closed, vClosed]);

  // ── Report ──
  const ist = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const rep = await call(`/api/v1/field/report?from=${ist}&to=${ist}`, M);
  const ar = rep.body.rows?.find((r) => r.userId === arjunId);
  check('the field report has duty time, km, visits, beat coverage and outcomes per person', ar && ar.visits === 4 && ar.completed === 4 && ar.km > 2 && ar.dutyMinutes >= 119 && ar.plannedStops === 2 && ar.coveredStops === 1 && ar.coverage === 50 && ar.outcomes.order === 2 && ar.awayCheckIns === 1, ar);
  const csv = await call(`/api/v1/field/report?from=${ist}&to=${ist}&format=csv`, M);
  const csvText = csv.buf.toString();
  check('the report downloads as CSV', csv.status === 200 && (csv.headers.get('content-type') ?? '').includes('text/csv') && csvText.startsWith('Person,Days on duty') && csvText.includes('Arjun'), csvText.slice(0, 120));
  const rmRep = await call(`/api/v1/field/report?from=${ist}&to=${ist}`, R);
  const long = await call('/api/v1/field/report?from=2026-01-01&to=2026-06-30', M);
  check('a sales executive\'s report shows only themselves; ranges are limited', rmRep.status === 200 && rmRep.body.rows.length === 1 && rmRep.body.rows[0].userId === arjunId && long.status === 400, [rmRep.body.rows?.length, long.status]);

  // ── Isolation and audit ──
  const abcVisits = await call('/api/v1/field/visits', { token: abc, tenant: 'abc' });
  const abcVoice = await call(`/api/v1/field/visits/${in1.body.id}/voice`, { token: abc, tenant: 'abc' });
  check('another organization sees none of this', abcVoice.status === 404 && (abcVisits.status !== 200 || !abcVisits.body.length), [abcVoice.status, abcVisits.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('duty, beats and customer places are audited', ['field.duty_started', 'field.duty_ended', 'field.beat_created', 'field.beat_updated', 'field.place_set'].every((a) => audit.includes(a)), null);
} catch (e) {
  check('the suite ran to the end', false, String(e?.stack ?? e));
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
