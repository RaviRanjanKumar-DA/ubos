import { resolvePermissions, type DataScope, type PermissionKey, type RoleAssignment } from '@ubos/shared';
import type { Tx } from '@ubos/database';

export interface Holder { id: string; name: string; email: string; totpEnabled: boolean; mustChangePassword: boolean; passwordChangedAt: Date | null; createdAt: Date; perms: Record<string, string> }

/** Active people with their organization-view permissions (roles resolved exactly as at sign-in, without plan limits). */
export async function activePeople(tx: Tx): Promise<Holder[]> {
  const users = await tx.user.findMany({
    where: { isActive: true }, take: 5000,
    select: { id: true, name: true, email: true, totpEnabled: true, mustChangePassword: true, passwordChangedAt: true, createdAt: true, roles: { select: { workspaceId: true, validFrom: true, validTo: true, role: { select: { name: true, permissions: { select: { scope: true, isDeny: true, permission: { select: { key: true } } } } } } } } },
  });
  return users.map((u) => {
    const assignments: RoleAssignment[] = u.roles.map((r) => ({ roleName: r.role.name, workspaceId: r.workspaceId, validFrom: r.validFrom, validTo: r.validTo, grants: r.role.permissions.map((p) => ({ key: p.permission.key, scope: p.scope as DataScope, isDeny: p.isDeny })) }));
    const { roles: _r, ...rest } = u;
    return { ...rest, perms: resolvePermissions(assignments, { workspaceId: null }) as Record<string, string> };
  });
}

/** People who hold any of `keys` for the whole organization. */
export function holdersOf(people: Holder[], keys: PermissionKey[]) {
  return people.filter((p) => keys.some((k) => p.perms[k] === 'ORGANIZATION'));
}
