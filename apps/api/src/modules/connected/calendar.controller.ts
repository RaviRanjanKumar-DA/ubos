import { BadRequestException, HttpException, NotFoundException } from '../../http/exceptions';
import { JwtService } from '../../auth/jwt';
import type { Response } from 'express';
import { createHash } from 'crypto';
import { z } from 'zod';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { encrypt, randomToken } from '../../auth/crypto';
import { startState } from './connected.controller';
import { CalendarService, ReconnectCalendar } from './calendar.service';
import { CAL, calConfigured, connectCallback, isCalProvider, MAIL, type CalProvider } from './providers';
import { controller, param } from '../../http/router';

const Patch_ = z.object({ pushTasks: z.boolean() }).strict();

/** Each person connects their own Google or Outlook calendar (5.16). */
export class CalendarSyncController {
  constructor(private db: DbService, private jwt: JwtService, private cal: CalendarService) {}

  list() {
    return this.db.tenant(async (tx) => ({
      providers: { gcal: calConfigured('gcal'), mscal: calConfigured('mscal') },
      accounts: await tx.calendarAccount.findMany({ where: { userId: auth().userId, status: { not: 'disconnected' } }, select: { id: true, provider: true, email: true, status: true, pushTasks: true, connectedAt: true, lastSyncAt: true, lastError: true, pushed: true, pulled: true } }),
    }));
  }

  async start(provider: string, res: Response) {
    if (!isCalProvider(provider)) throw new NotFoundException({ code: 'UNKNOWN_PROVIDER', message: 'Unknown provider' });
    if (!calConfigured(provider)) throw new BadRequestException({ code: 'PROVIDER_NOT_CONFIGURED', message: 'This provider has not been set up on the server yet' });
    const verifier = randomToken(32);
    const state = await startState(this.jwt, res, provider, verifier);
    const c = CAL[provider], p = MAIL[c.base];
    const url = new URL(p.authorize());
    url.search = new URLSearchParams({ client_id: p.clientId()!, redirect_uri: connectCallback(provider), response_type: 'code', scope: c.scope, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...p.extra }).toString();
    return { url: url.toString() };
  }

  async sync(id: string) {
    const a = await this.own(id);
    try { return await this.cal.syncAccount(a.id); }
    catch (e) {
      throw new HttpException({ code: e instanceof ReconnectCalendar ? 'RECONNECT_CALENDAR' : 'CALENDAR_SYNC_FAILED', message: e instanceof ReconnectCalendar ? 'Reconnect your calendar, then try again' : `The calendar could not be synced: ${e instanceof Error ? e.message : 'failed'}` }, 502);
    }
  }

  async update(id: string, body: unknown) {
    const input = parse(Patch_, body);
    await this.own(id);
    return this.db.tenant((tx) => tx.calendarAccount.update({ where: { id }, data: input, select: { id: true, pushTasks: true } }));
  }

  /** UBOS's own events are taken out of the calendar; the tasks in UBOS stay. */
  async disconnect(id: string) {
    const a = await this.own(id);
    const removed = await this.cal.removeAll(a);
    await this.db.tenant(async (tx) => {
      await tx.calendarAccount.update({ where: { id }, data: { status: 'disconnected', tokensEncrypted: null } });
      await this.db.audit(tx, { entity: 'calendar_account', entityId: id, action: 'calendar.disconnected', newValue: { email: a.email, provider: a.provider, removed } });
    });
    return { ok: true, removed };
  }

  private async own(id: string) {
    const a = await this.db.tenant((tx) => tx.calendarAccount.findFirst({ where: { id, userId: auth().userId, status: { not: 'disconnected' } } }));
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Calendar not found' });
    return a;
  }
}

/** Routes of CalendarSyncController (Express). */
export const CalendarSyncRoutes = controller({ prefix: 'api/v1/calendar-sync', feature: 'module.crm', create: (get) => new CalendarSyncController(get(DbService), get(JwtService), get(CalendarService)) }, (r, c) => {
  r.get('', { perm: 'crm.lead.view' }, () => c.list());
  r.post(':provider/start', { perm: 'crm.lead.view' }, (req, res) => c.start(param(req, 'provider'), res));
  r.post(':id/sync', { perm: 'crm.lead.view', status: 200 }, (req) => c.sync(param(req, 'id')));
  r.patch(':id', { perm: 'crm.lead.view' }, (req) => c.update(param(req, 'id'), req.body));
  r.post(':id/disconnect', { perm: 'crm.lead.view', status: 200 }, (req) => c.disconnect(param(req, 'id')));
});

/** The browser came back from Google or Microsoft with calendar permission. Called by the shared connect callback. */
export async function connectCalendar(db: DbService, cal: CalendarService, provider: CalProvider, code: string, verifier: string) {
  const p = MAIL[CAL[provider].base];
  const res = await fetch(p.token(), { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: p.clientId()!, client_secret: p.clientSecret()!, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: connectCallback(provider) }) });
  if (!res.ok) return 'FAILED';
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  const who = await fetch(p.userinfo(), { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15_000) });
  if (!who.ok) return 'FAILED';
  const u = (await who.json()) as { email?: string; preferred_username?: string };
  const email = (u.email ?? u.preferred_username ?? '').toLowerCase();
  if (!email) return 'FAILED';
  const tokensEncrypted = encrypt(JSON.stringify({ access: t.access_token, refresh: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 }));
  const row = await db.tenant(async (tx) => {
    const key = { tenantId_userId_provider: { tenantId: tenantId(), userId: auth().userId, provider } };
    const row = await tx.calendarAccount.upsert({ where: key, create: { tenantId: tenantId(), userId: auth().userId, provider, email, tokensEncrypted }, update: { email, tokensEncrypted, provider, status: 'active', lastError: null } });
    await db.audit(tx, { entity: 'calendar_account', entityId: row.id, action: 'calendar.connected', newValue: { email, provider } });
    return row;
  });
  // A first sync right away, so the person sees their meetings land; a failure here is retried by the scheduler.
  await cal.syncAccount(row.id).catch(() => undefined);
  return 'CALENDAR_OK';
}
