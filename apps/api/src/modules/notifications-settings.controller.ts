import { isDevMode } from '../common/env';
import { BadRequestException, ForbiddenException } from '../http/exceptions';
import { z } from 'zod';
import { DASHBOARD_TEMPLATES } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { SchedulerService } from './scheduler.service';
import { controller, param } from '../http/router';

const OrgSettings = z.object({ digestHour: z.number().int().min(0).max(23), reminderMinutes: z.number().int().min(0).max(1440) });
const MySettings = z.object({ digestEnabled: z.boolean() });
const Recording = z.object({
  recordingMode: z.enum(['ubos', 'provider']), recordingRetentionDays: z.number().int().min(1).max(3650).nullable(),
  unknownCallerWorkspaceId: z.string().uuid().nullable().optional(), dispositionRequired: z.boolean().optional(),
});
const Subscription = z.object({ frequency: z.enum(['daily', 'weekly']).default('daily'), hour: z.number().int().min(0).max(23).default(9) });

/** Reminder & daily-summary settings, "email me this dashboard", and running the scheduler on demand. */
export class NotificationsSettingsController {
  constructor(private db: DbService, private scheduler: SchedulerService) {}

  get() {
    return this.db.tenant(async (tx) => {
      const [org, me] = await Promise.all([
        tx.organizationSetting.findUnique({ where: { tenantId: tenantId() }, select: { digestHour: true, reminderMinutes: true } }),
        tx.user.findUnique({ where: { id: auth().userId }, select: { digestEnabled: true, lastDigestAt: true } }),
      ]);
      return { digestHour: org?.digestHour ?? 9, reminderMinutes: org?.reminderMinutes ?? 15, digestEnabled: me?.digestEnabled ?? true, lastDigestAt: me?.lastDigestAt ?? null, canManage: auth().permissions['org.security.manage'] === 'ORGANIZATION' };
    });
  }

  saveOrg(body: unknown) {
    const input = parse(OrgSettings, body);
    return this.db.tenant(async (tx) => {
      await tx.organizationSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...input }, update: input });
      await this.db.audit(tx, { entity: 'settings', entityId: 'notifications', action: 'settings.notifications_changed', newValue: input });
      return input;
    });
  }

  /** Each person can switch their own daily summary off or on. */
  /** Calling on the organization's plan (cloud / SIM) and how call recordings are stored. */
  calling() {
    return this.db.tenant(async (tx) => {
      const sub = await tx.subscription.findFirst({ where: { status: { in: ['active', 'trialing'] } }, include: { plan: { include: { features: true } } }, orderBy: { currentPeriodEnd: 'desc' } });
      const org = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() }, select: { recordingMode: true, recordingRetentionDays: true, unknownCallerWorkspaceId: true, dispositionRequired: true } });
      const features = sub?.plan.features.map((f) => f.featureKey) ?? [];
      const planDays = sub?.plan.recordingRetentionDays ?? 0;
      return {
        plan: sub?.plan.name ?? null, cloudCalling: features.includes('module.telephony'), simCalling: features.includes('module.sim_calling'),
        planRetentionDays: planDays, recordingMode: org?.recordingMode ?? 'ubos', recordingRetentionDays: org?.recordingRetentionDays ?? null,
        effectiveRetentionDays: Math.min(planDays, org?.recordingRetentionDays ?? planDays),
        unknownCallerWorkspaceId: org?.unknownCallerWorkspaceId ?? null, dispositionRequired: !!org?.dispositionRequired,
        workspaces: await tx.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }), canManage: auth().permissions['org.security.manage'] === 'ORGANIZATION',
      };
    });
  }

  saveCalling(body: unknown) {
    const input = parse(Recording, body);
    return this.db.tenant(async (tx) => {
      const sub = await tx.subscription.findFirst({ where: { status: { in: ['active', 'trialing'] } }, include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' } });
      const max = sub?.plan.recordingRetentionDays ?? 0;
      if (input.recordingRetentionDays !== null && input.recordingRetentionDays > max) {
        throw new BadRequestException({ code: 'OVER_PLAN', message: `Your plan keeps recordings for up to ${max} days` });
      }
      if (input.unknownCallerWorkspaceId && !(await tx.workspace.findFirst({ where: { id: input.unknownCallerWorkspaceId, isArchived: false } }))) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Unknown business line' });
      await tx.organizationSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...input }, update: input });
      await this.db.audit(tx, { entity: 'settings', entityId: 'calling', action: 'settings.recordings_changed', newValue: input });
      return input;
    });
  }

  saveMine(body: unknown) {
    const { digestEnabled } = parse(MySettings, body);
    return this.db.tenant(async (tx) => {
      await tx.user.update({ where: { id: auth().userId }, data: { digestEnabled } });
      return { digestEnabled };
    });
  }

  subscription(id: string) {
    return this.db.tenant((tx) => tx.dashboardSubscription.findUnique({ where: { userId_dashboardId: { userId: auth().userId, dashboardId: id } } }));
  }

  /** "Email me this dashboard" — only for dashboards the person can open; numbers follow their own access. */
  subscribe(id: string, body: unknown) {
    const input = parse(Subscription, body);
    return this.db.tenant(async (tx) => {
      if (id.startsWith('tpl:')) {
        if (!DASHBOARD_TEMPLATES.some((t) => `tpl:${t.key}` === id)) throw new BadRequestException({ code: 'DASHBOARD_NOT_FOUND', message: 'Dashboard not found' });
      } else {
        const d = await tx.dashboard.findUnique({ where: { id } });
        const roles = (await tx.role.findMany({ where: { name: { in: auth().assignments.map((x) => x.roleName) } }, select: { id: true } })).map((r) => r.id);
        const me = auth();
        const visible = d && (d.ownerId === me.userId || me.permissions['dashboard.manage'] === 'ORGANIZATION' || d.sharedUserIds.includes(me.userId)
          || d.sharedRoleIds.some((r) => roles.includes(r)) || d.defaultForRoleIds.some((r) => roles.includes(r)) || (!!me.teamId && d.sharedTeamIds.includes(me.teamId))
          || d.sharedWorkspaceIds.some((w) => me.accessibleWorkspaceIds.includes(w)));
        if (!visible) throw new BadRequestException({ code: 'DASHBOARD_NOT_FOUND', message: 'Dashboard not found' });
      }
      return tx.dashboardSubscription.upsert({
        where: { userId_dashboardId: { userId: auth().userId, dashboardId: id } },
        create: { tenantId: tenantId(), userId: auth().userId, dashboardId: id, ...input },
        update: input,
      });
    });
  }

  unsubscribe(id: string) {
    return this.db.tenant(async (tx) => {
      await tx.dashboardSubscription.deleteMany({ where: { userId: auth().userId, dashboardId: id } });
      return { ok: true };
    });
  }

  /** Sends due reminders, summaries and dashboard emails for this organization now (admins). */
  async runNow() {
    if (!isDevMode() && process.env.ALLOW_RUN_NOW !== 'true') throw new ForbiddenException({ code: 'DISABLED', message: 'Not available here' });
    return this.scheduler.tick(tenantId());
  }
}

/** Routes of NotificationsSettingsController (Express). */
export const NotificationsSettingsRoutes = controller({ prefix: 'api/v1', create: (get) => new NotificationsSettingsController(get(DbService), get(SchedulerService)) }, (r, c) => {
  r.get('settings/notifications', { perm: 'dashboard.view' }, () => c.get());
  r.put('settings/notifications', { perm: 'org.security.manage', minScope: 'ORGANIZATION' }, (req) => c.saveOrg(req.body));
  r.get('settings/calling', { perm: 'dashboard.view' }, () => c.calling());
  r.put('settings/calling', { perm: 'org.security.manage', minScope: 'ORGANIZATION' }, (req) => c.saveCalling(req.body));
  r.put('me/notifications', {}, (req) => c.saveMine(req.body));
  r.get('dashboards/:id/subscription', { perm: 'dashboard.view' }, (req) => c.subscription(param(req, 'id')));
  r.put('dashboards/:id/subscription', { perm: 'dashboard.view' }, (req) => c.subscribe(param(req, 'id'), req.body));
  r.delete('dashboards/:id/subscription', { perm: 'dashboard.view' }, (req) => c.unsubscribe(param(req, 'id')));
  r.post('automation/run-now', { perm: 'org.security.manage', minScope: 'ORGANIZATION', status: 200 }, () => c.runNow());
});
