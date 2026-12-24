import { accessibleWorkspaceIds, DataScope, FeatureKey, resolvePermissions, RoleAssignment } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import type { DbService } from './db.service';
import { ForbiddenException } from '../http/exceptions';
import { ipAllowed, normalizeIp } from '../auth/ip';
import { AuthInfo, contextStore, TenantInfo } from './context';

/** The plan's modules for the organization in context (subscription features + overrides). */
export async function tenantFeatures(tx: Tx) {
  const sub = await tx.subscription.findFirst({ where: { status: { in: ['active', 'trialing'] } }, include: { plan: { include: { features: true } } }, orderBy: { currentPeriodEnd: 'desc' } });
  const features = new Set<FeatureKey>((sub?.plan.features ?? []).map((f) => f.featureKey as FeatureKey));
  for (const o of await tx.tenantEntitlement.findMany()) { if (o.enabled) features.add(o.featureKey as FeatureKey); else features.delete(o.featureKey as FeatureKey); }
  return { features, plan: sub?.plan ?? null };
}

/**
 * Whether the licence of the organization in context includes a module or service. For background work and public
 * addresses: they have no route rule, and must stop when the owner takes the module out of the licence.
 */
export async function licensed(db: DbService, feature: FeatureKey): Promise<boolean> {
  return (await db.tenant((tx) => tenantFeatures(tx))).features.has(feature);
}

/**
 * The rules every sign-in on the website must meet, for the ways in that carry their own token (phone app, browser
 * extension, AI assistants, Slack and Teams): own password chosen, two-factor set up where the role needs it, and an
 * allowed network. `ip` is left out where the call comes from another company's server and not from the person.
 */
export async function assertPersonReady(db: DbService, a: AuthInfo, ip?: string | null) {
  if (a.mustChangePassword) throw new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Please set a new password on the UBOS website first' });
  if (a.mfaSetupRequired) throw new ForbiddenException({ code: 'MFA_SETUP_REQUIRED', message: 'Your organization requires two-factor authentication. Please set it up on the UBOS website first.' });
  if (ip === undefined) return;
  const s = await db.tenant((tx) => tx.organizationSetting.findFirst({ select: { ipAllowlist: true } }));
  if (s && !ipAllowed(normalizeIp(ip ?? ''), s.ipAllowlist)) throw new ForbiddenException({ code: 'IP_NOT_ALLOWED', message: 'Your organization does not allow UBOS from this network' });
}

/**
 * The same permissions the person gets when signed in (organization view) — for work done on their behalf outside a
 * browser session: scheduled emails, the phone app.
 */
export async function authFor(db: DbService, t: TenantInfo, userId: string, sessionId = 'system'): Promise<AuthInfo> {
  return contextStore.run({ traceId: 'auth', ip: null, tenant: t }, () => db.tenant(async (tx: Tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } } });
    const workspaces = await tx.workspace.findMany({ where: { isArchived: false }, select: { id: true } });
    const { features } = await tenantFeatures(tx);
    const settings = await tx.organizationSetting.findFirst({ select: { require2faRoles: true } });
    const assignments: RoleAssignment[] = user.roles.map((r) => ({
      roleName: r.role.name, workspaceId: r.workspaceId, validFrom: r.validFrom, validTo: r.validTo,
      grants: r.role.permissions.map((p) => ({ key: p.permission.key, scope: p.scope as DataScope, isDeny: p.isDeny })),
    }));
    return {
      userId: user.id, sessionId, totpEnabled: user.totpEnabled, mustChangePassword: user.mustChangePassword,
      mfaSetupRequired: !user.totpEnabled && assignments.some((r) => settings?.require2faRoles.includes(r.roleName)), name: user.name, email: user.email,
      teamId: user.teamId, assignments, workspaceId: null, accessibleWorkspaceIds: accessibleWorkspaceIds(assignments, workspaces.map((w) => w.id)),
      permissions: resolvePermissions(assignments, { workspaceId: null, features }), features,
    };
  }));
}
