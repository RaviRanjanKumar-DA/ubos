import { Logger } from '../../common/logger';
import type { Tx } from '@ubos/database';
import { LIVE_TENANT_STATUSES } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { contextStore } from '../../common/context';
import { activity } from '../../common/lead-ops';
import { decrypt, encrypt } from '../../auth/crypto';
import { CAL, MAIL, type CalProvider } from './providers';
import { appBase } from '../../common/addresses';

interface Tokens { access: string; refresh?: string; expiresAt: number }
interface Account { id: string; tenantId: string; userId: string; provider: string; email: string; tokensEncrypted: string | null; pushTasks: boolean }
interface TaskRow { id: string; leadId: string | null; type: string; title: string; notes: string | null; dueAt: Date; durationMin: number | null; location: string | null; meetingUrl: string | null; assigneeId: string; cancelledAt: Date | null; updatedAt: Date }
/** One outside event, the same shape for Google and Outlook. */
export interface CalEvent { id: string; title: string; start: Date; end: Date; cancelled: boolean; free: boolean; allDay: boolean }

export class ReconnectCalendar extends Error {}

/** Sync window: a week back, two months ahead. */
const BACK_DAYS = 7;
const AHEAD_DAYS = 60;
const MAX_EVENTS = 1000;
const MIN = 60_000;

/** A Graph date without a zone is UTC because we ask for UTC. */
const msDate = (d?: { dateTime?: string }) => new Date(d?.dateTime ? (/[zZ]|[+-]\d\d:\d\d$/.test(d.dateTime) ? d.dateTime : `${d.dateTime}Z`) : NaN);
const gDate = (d?: { dateTime?: string; date?: string }) => new Date(d?.dateTime ?? `${d?.date}T00:00:00Z`);

/** What UBOS writes to the outside event. Notes stay in UBOS; only a link back is sent. */
export function eventBody(provider: CalProvider, t: TaskRow) {
  const end = new Date(t.dueAt.getTime() + (t.durationMin ?? 30) * MIN);
  const lines = [t.meetingUrl ? `Video meeting: ${t.meetingUrl}` : null, `Open in UBOS: ${appBase()}${t.leadId ? `/app/leads/${t.leadId}` : '/app/calendar'}`].filter(Boolean).join('\n');
  const title = t.type === 'call' ? `Call: ${t.title}` : t.title;
  const location = t.location ?? t.meetingUrl ?? undefined;
  if (provider === 'gcal') return { summary: title, description: lines, location, start: { dateTime: t.dueAt.toISOString() }, end: { dateTime: end.toISOString() } };
  return { subject: title, body: { contentType: 'text', content: lines }, location: location ? { displayName: location } : undefined, start: { dateTime: t.dueAt.toISOString().replace('Z', ''), timeZone: 'UTC' }, end: { dateTime: end.toISOString().replace('Z', ''), timeZone: 'UTC' } };
}

/** Two-way sync of tasks and meetings with each person's Google or Outlook calendar. */
export class CalendarService {
  private readonly log = new Logger('Calendar');
  constructor(private db: DbService) {}

  private async access(a: Account) {
    if (!a.tokensEncrypted) throw new ReconnectCalendar('Not connected');
    const t = JSON.parse(decrypt(a.tokensEncrypted)) as Tokens;
    if (t.expiresAt > Date.now() + MIN) return t.access;
    if (!t.refresh) throw new ReconnectCalendar('Permission expired');
    const p = MAIL[CAL[a.provider as CalProvider].base];
    const res = await fetch(p.token(), { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: p.clientId() ?? '', client_secret: p.clientSecret() ?? '', grant_type: 'refresh_token', refresh_token: t.refresh }) });
    if (res.status === 400 || res.status === 401) throw new ReconnectCalendar('Permission was withdrawn');
    if (!res.ok) throw new Error(`Token refresh failed (HTTP ${res.status})`);
    const j = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
    const next: Tokens = { access: j.access_token, refresh: j.refresh_token ?? t.refresh, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
    await this.db.tenant((tx) => tx.calendarAccount.update({ where: { id: a.id }, data: { tokensEncrypted: encrypt(JSON.stringify(next)) } }));
    return next.access;
  }

  /** null for an event that is already gone (404/410). */
  private async call<T>(token: string, url: string, init: RequestInit = {}): Promise<T | null> {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'outlook.timezone="UTC"', ...(init.headers ?? {}) } });
    const text = await res.text();
    if (res.status === 401 || (res.status === 403 && /insufficient|access.?denied|not.?authorized|forbidden/i.test(text) && !/rate/i.test(text))) throw new ReconnectCalendar('The calendar refused access');
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw new Error(`The calendar answered HTTP ${res.status}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  async listEvents(provider: CalProvider, token: string, from: Date, to: Date): Promise<CalEvent[]> {
    const api = CAL[provider].api(), out: CalEvent[] = [];
    if (provider === 'gcal') {
      let page: string | undefined;
      do {
        const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', showDeleted: 'true', maxResults: '250', ...(page ? { pageToken: page } : {}) });
        const r = await this.call<{ items?: { id: string; status?: string; summary?: string; transparency?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }[]; nextPageToken?: string }>(token, `${api}/calendars/primary/events?${q}`);
        for (const e of r?.items ?? []) out.push({ id: e.id, title: e.summary ?? '', start: gDate(e.start), end: gDate(e.end), cancelled: e.status === 'cancelled', free: e.transparency === 'transparent', allDay: !e.start?.dateTime });
        page = r?.nextPageToken;
      } while (page && out.length < MAX_EVENTS);
    } else {
      let url: string | undefined = `${api}/me/calendarView?${new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: '100', $select: 'id,subject,start,end,isCancelled,showAs,isAllDay' })}`;
      while (url && out.length < MAX_EVENTS) {
        const r: { value?: { id: string; subject?: string; isCancelled?: boolean; showAs?: string; isAllDay?: boolean; start?: { dateTime?: string }; end?: { dateTime?: string } }[]; '@odata.nextLink'?: string } | null = await this.call(token, url);
        for (const e of r?.value ?? []) out.push({ id: e.id, title: e.subject ?? '', start: msDate(e.start), end: msDate(e.end), cancelled: !!e.isCancelled, free: e.showAs === 'free', allDay: !!e.isAllDay });
        url = r?.['@odata.nextLink'];
      }
    }
    return out.filter((e) => !Number.isNaN(e.start.getTime()) && !Number.isNaN(e.end.getTime()));
  }

  private async putEvent(provider: CalProvider, token: string, t: TaskRow, externalId: string | null) {
    const api = CAL[provider].api();
    const path = provider === 'gcal' ? `${api}/calendars/primary/events` : `${api}/me/events`;
    const body = JSON.stringify(eventBody(provider, t));
    if (externalId) {
      const r = await this.call<{ id: string }>(token, `${path}/${encodeURIComponent(externalId)}`, { method: 'PATCH', body });
      if (r) return r.id ?? externalId;
    }
    const r = await this.call<{ id: string }>(token, path, { method: 'POST', body });
    if (!r?.id) throw new Error('The calendar did not return the new event');
    return r.id;
  }

  private async deleteEvent(provider: CalProvider, token: string, externalId: string) {
    const api = CAL[provider].api();
    await this.call(token, `${provider === 'gcal' ? `${api}/calendars/primary/events` : `${api}/me/events`}/${encodeURIComponent(externalId)}`, { method: 'DELETE' });
  }

  /** Every minute from the scheduler; each calendar at most once every CALENDAR_SYNC_MINUTES (default 5). */
  async syncDue() {
    const every = Math.max(1, Number(process.env.CALENDAR_SYNC_MINUTES) || 5) * MIN;
    const due = await this.db.platform.calendarAccount.findMany({ where: { status: 'active', OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(Date.now() - every) } }] }, take: 50, orderBy: { lastSyncAt: 'asc' } });
    for (const a of due) {
      const t = await this.db.platform.tenant.findUnique({ where: { id: a.tenantId } });
      if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) continue;
      await contextStore.run({ traceId: `calendar-${Date.now()}`, ip: null, tenant: { id: t.id, slug: t.slug, name: t.name, status: t.status } }, () => this.syncAccount(a.id)).catch((e) => this.log.error(e instanceof Error ? e.message : e));
    }
  }

  /** Push UBOS changes out, then read the calendar back. Runs inside the tenant's context. */
  async syncAccount(id: string) {
    const a = await this.db.tenant((tx) => tx.calendarAccount.findUnique({ where: { id } }));
    if (!a || a.status === 'disconnected') return { pushed: 0, removed: 0, changed: 0, cancelled: 0, busy: 0 };
    const provider = a.provider as CalProvider;
    try {
      const token = await this.access(a);
      const out = await this.push(a, provider, token);
      const back = await this.pull(a, provider, token);
      await this.db.tenant((tx) => tx.calendarAccount.update({ where: { id }, data: { status: 'active', lastError: null, lastSyncAt: new Date(), pushed: { increment: out.pushed }, pulled: { increment: back.changed + back.cancelled } } }));
      return { ...out, ...back };
    } catch (e) {
      const message = (e instanceof Error ? e.message : 'Failed').slice(0, 300);
      await this.db.tenant((tx) => tx.calendarAccount.update({ where: { id }, data: { lastSyncAt: new Date(), lastError: message, ...(e instanceof ReconnectCalendar ? { status: 'error' } : {}) } }));
      throw e;
    }
  }

  private window() {
    const now = Date.now();
    return { from: new Date(now - BACK_DAYS * 86_400_000), to: new Date(now + AHEAD_DAYS * 86_400_000) };
  }

  /** Meetings and calls (and plain tasks when asked) that changed since they last went out. */
  private async push(a: Account, provider: CalProvider, token: string) {
    const { from, to } = this.window();
    const { tasks, links, gone } = await this.db.tenant(async (tx) => {
      const tasks = (await tx.task.findMany({ where: { assigneeId: a.userId, dueAt: { gte: from, lte: to }, ...(a.pushTasks ? {} : { type: { in: ['meeting', 'call'] } }) }, orderBy: { dueAt: 'asc' }, take: 500 })) as TaskRow[];
      const links = await tx.calendarLink.findMany({ where: { accountId: a.id } });
      // Linked tasks given to someone else, or now outside what this person sends out, leave this calendar.
      const linkedIds = links.map((l) => l.taskId).filter((tid) => !tasks.some((t) => t.id === tid));
      const others = linkedIds.length ? await tx.task.findMany({ where: { id: { in: linkedIds } }, select: { id: true, assigneeId: true, type: true, cancelledAt: true } }) : [];
      const gone = links.filter((l) => { const o = others.find((x) => x.id === l.taskId); return !!o && (o.assigneeId !== a.userId || o.cancelledAt || (!a.pushTasks && o.type === 'task')); });
      return { tasks, links, gone };
    });
    let pushed = 0, removed = 0;
    for (const l of gone) {
      await this.deleteEvent(provider, token, l.externalId);
      await this.db.tenant((tx) => tx.calendarLink.delete({ where: { id: l.id } }));
      removed++;
    }
    for (const t of tasks) {
      const l = links.find((x) => x.taskId === t.id);
      if (t.cancelledAt) {
        if (l) { await this.deleteEvent(provider, token, l.externalId); await this.db.tenant((tx) => tx.calendarLink.delete({ where: { id: l.id } })); removed++; }
        continue;
      }
      if (l && l.pushedAt >= t.updatedAt) continue;
      const externalId = await this.putEvent(provider, token, t, l?.externalId ?? null);
      await this.db.tenant((tx) => (l
        ? tx.calendarLink.update({ where: { id: l.id }, data: { externalId, pushedAt: new Date() } })
        : tx.calendarLink.create({ data: { tenantId: a.tenantId, accountId: a.id, taskId: t.id, externalId, pushedAt: new Date() } })));
      pushed++;
    }
    return { pushed, removed };
  }

  /** A moved or renamed event moves the task; a deleted one cancels it. Every other event only blocks time. */
  private async pull(a: Account, provider: CalProvider, token: string) {
    const { from, to } = this.window();
    const events = await this.listEvents(provider, token, from, to);
    const byId = new Map(events.map((e) => [e.id, e]));
    return this.db.tenant(async (tx) => {
      const links = await tx.calendarLink.findMany({ where: { accountId: a.id } });
      const tasks = new Map(((await tx.task.findMany({ where: { id: { in: links.map((l) => l.taskId) } } })) as TaskRow[]).map((t) => [t.id, t]));
      let changed = 0, cancelled = 0;
      const linked = new Set<string>();
      for (const l of links) {
        linked.add(l.externalId);
        const t = tasks.get(l.taskId);
        if (!t) { await tx.calendarLink.delete({ where: { id: l.id } }); continue; }
        if (t.cancelledAt) continue;
        const e = byId.get(l.externalId);
        // Only events inside the window can be judged missing; a list cut short at MAX_EVENTS judges nothing.
        const inWindow = t.dueAt >= from && t.dueAt <= to && events.length < MAX_EVENTS;
        if ((!e && inWindow) || e?.cancelled) {
          await this.cancelTask(tx, t, a.userId);
          await tx.calendarLink.delete({ where: { id: l.id } });
          cancelled++;
          continue;
        }
        if (!e) continue;
        const title = t.type === 'call' ? e.title.replace(/^Call:\s*/, '') : e.title;
        const durationMin = Math.max(5, Math.round((e.end.getTime() - e.start.getTime()) / MIN));
        const patch: { dueAt?: Date; durationMin?: number; title?: string; remindedAt?: null } = {};
        if (e.start.getTime() !== t.dueAt.getTime()) { patch.dueAt = e.start; patch.remindedAt = null; }
        if (durationMin !== (t.durationMin ?? 30) && durationMin <= 24 * 60) patch.durationMin = durationMin;
        if (title.trim() && title.trim().slice(0, 300) !== t.title) patch.title = title.trim().slice(0, 300);
        if (!Object.keys(patch).length) continue;
        await tx.task.update({ where: { id: t.id }, data: patch });
        await tx.calendarLink.update({ where: { id: l.id }, data: { pushedAt: new Date(Date.now() + 1000), pulledAt: new Date() } });
        if (t.leadId && patch.dueAt) {
          const lead = await tx.lead.findUnique({ where: { id: t.leadId }, select: { id: true, tenantId: true, workspaceId: true } });
          if (lead) await tx.leadActivity.create({ data: activity(lead, a.userId, { type: 'task', remark: `${t.type === 'call' ? 'Call' : 'Meeting'} moved in ${provider === 'gcal' ? 'Google Calendar' : 'Outlook'} to ${patch.dueAt.toISOString()}`, data: { taskId: t.id, from: t.dueAt.toISOString(), to: patch.dueAt.toISOString() } }) });
        }
        await this.db.audit(tx, { entity: 'task', entityId: t.id, action: 'task.calendar_changed', oldValue: { dueAt: t.dueAt, title: t.title, durationMin: t.durationMin }, newValue: patch as never });
        changed++;
      }
      // Busy times: replace this calendar's blocks with what it holds now.
      const busy = events.filter((e) => !linked.has(e.id) && !e.cancelled && !e.free && !e.allDay && e.end > e.start);
      await tx.calendarBusy.deleteMany({ where: { accountId: a.id } });
      if (busy.length) await tx.calendarBusy.createMany({ data: busy.map((e) => ({ tenantId: a.tenantId, accountId: a.id, userId: a.userId, externalId: e.id, startAt: e.start, endAt: e.end })), skipDuplicates: true });
      return { changed, cancelled, busy: busy.length };
    });
  }

  private async cancelTask(tx: Tx, t: TaskRow, userId: string) {
    const now = new Date();
    await tx.task.update({ where: { id: t.id }, data: { cancelledAt: now, cancelledById: userId, doneAt: now } });
    await tx.booking.updateMany({ where: { taskId: t.id, status: 'booked' }, data: { status: 'cancelled', cancelledAt: now } });
    if (t.leadId) {
      const lead = await tx.lead.findUnique({ where: { id: t.leadId }, select: { id: true, tenantId: true, workspaceId: true } });
      if (lead) await tx.leadActivity.create({ data: activity(lead, userId, { type: 'task', remark: `${t.type === 'call' ? 'Call' : 'Meeting'} "${t.title}" cancelled: it was deleted from the calendar`, data: { taskId: t.id } }) });
    }
    await this.db.audit(tx, { entity: 'task', entityId: t.id, action: 'task.calendar_cancelled', newValue: { title: t.title } });
  }

  /** On disconnect, UBOS's own events are taken out of the calendar if it still can, so nothing stale stays behind. */
  async removeAll(a: Account) {
    const provider = a.provider as CalProvider;
    const links = await this.db.tenant((tx) => tx.calendarLink.findMany({ where: { accountId: a.id } }));
    let removed = 0;
    try {
      const token = await this.access(a);
      for (const l of links) { await this.deleteEvent(provider, token, l.externalId); removed++; }
    } catch (e) { this.log.warn(`Could not clear calendar ${a.id}: ${e instanceof Error ? e.message : e}`); }
    await this.db.tenant(async (tx) => { await tx.calendarLink.deleteMany({ where: { accountId: a.id } }); await tx.calendarBusy.deleteMany({ where: { accountId: a.id } }); });
    return removed;
  }
}
