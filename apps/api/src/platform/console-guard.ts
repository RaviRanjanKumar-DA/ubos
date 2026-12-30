import type { Request } from 'express';
import { consoleAccess, consoleAllows, type ConsolePermission } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { SessionService } from '../auth/sessions';
import { ForbiddenException, UnauthorizedException } from '../http/exceptions';
import type { RouteRules } from '../http/router';

/** What a new person still has to do before the console opens: choose an own password, then turn on two-factor. */
export function setupLeft(u: { tempPasswordUntil: Date | null; twoFactorRequired: boolean; totpEnabled: boolean }): 'password' | '2fa' | null {
  return u.tempPasswordUntil ? 'password' : u.twoFactorRequired && !u.totpEnabled ? '2fa' : null;
}
const FULL = ['owner', 'admin'];
const refused = (message = 'Your role does not allow this. Ask the owner of this console.') => new ForbiddenException({ code: 'PERMISSION_DENIED', message });

/**
 * Platform staff guard: separate cookies and signing secret, so tenant sessions can never reach these routes. Then the
 * person's role: read fresh on every request, so a changed role or a switched-off person takes effect at once.
 */
export class PlatformGuard {
  constructor(private sessions: SessionService, private db: DbService) {}
  async check(req: Request, rules: RouteRules) {
    const token = this.sessions.tokenFrom(req, 'platform');
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Login required' });
    const claims = await this.sessions.verifyAccess('platform', token);
    const session = await this.db.platform.session.findUnique({ where: { id: claims.sid } });
    const out = () => new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'You were signed out, please log in again' });
    if (!session || session.revokedAt || session.platformUserId !== claims.sub) throw out();
    // Someone taken off the console, or past the 30-day limit, is out at once, not when the token runs out.
    const user = await this.db.platform.platformUser.findUnique({
      where: { id: claims.sub }, select: { isActive: true, role: true, totpEnabled: true, twoFactorRequired: true, tempPasswordUntil: true, ownRole: { select: { name: true, permissions: true } } },
    });
    if (!user?.isActive || session.expiresAt < new Date()) throw out();
    const c = ctx();
    c.platformUserId = claims.sub;
    c.consoleAccess = consoleAccess(user);
    (req as Request & { platformSessionId?: string }).platformSessionId = session.id;
    if (rules.console === 'self') return true;
    const left = setupLeft(user);
    if (left) throw new ForbiddenException({ code: left === 'password' ? 'PASSWORD_CHANGE_REQUIRED' : 'MFA_SETUP_REQUIRED', message: left === 'password' ? 'Choose your own password first' : 'Turn on two-factor sign-in first' });
    // A route that names no permission is closed to everyone but owners and administrators.
    if (!(rules.console ? consoleAllows(c.consoleAccess, rules.console) : FULL.includes(user.role))) throw refused();
    return true;
  }
}

/** Inside a handler: may this person see this part of the answer? */
export const hasConsole = (need: ConsolePermission | readonly ConsolePermission[]) => consoleAllows(ctx().consoleAccess ?? [], need);
/** Inside a handler: a second permission the request also needs. */
export function needConsole(need: ConsolePermission) { if (!hasConsole(need)) throw refused(); }
