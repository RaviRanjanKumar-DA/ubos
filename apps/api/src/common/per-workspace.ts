import { resolvePermissions, type PermissionKey } from '@ubos/shared';
import { ctx, type AuthInfo } from './context';

/**
 * Work done for a person outside a browser request (Slack / Teams commands, AI assistants) starts from their
 * organization view. Permissions differ per business line (an RM in one, a manager in another), so each business line
 * the person can open is checked on its own, exactly as a signed-in request for that business line would be.
 */
export function asWorkspace(base: AuthInfo, workspaceId: string): AuthInfo {
  return { ...base, workspaceId, permissions: resolvePermissions(base.assignments, { workspaceId, features: base.features }) };
}

/** Runs `build` once per business line where the person has `perm`, with that business line's permissions in context. */
export async function perWorkspace<T>(base: AuthInfo, perm: PermissionKey, build: (workspaceId: string) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  try {
    for (const ws of base.accessibleWorkspaceIds) {
      const a = asWorkspace(base, ws);
      if (!a.permissions[perm]) continue;
      ctx().auth = a;
      out.push(await build(ws));
    }
  } finally { ctx().auth = base; }
  return out;
}

/** Runs `fn` with one business line's permissions in context, or returns null when the person lacks `perm` there. */
export async function inWorkspace<T>(base: AuthInfo, workspaceId: string, perm: PermissionKey, fn: () => Promise<T>): Promise<T | null> {
  if (!base.accessibleWorkspaceIds.includes(workspaceId)) return null;
  const a = asWorkspace(base, workspaceId);
  if (!a.permissions[perm]) return null;
  try { ctx().auth = a; return await fn(); } finally { ctx().auth = base; }
}
