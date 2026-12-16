import type { ControllerRoutes } from './http/router';
import { AuthRoutes } from './modules/auth.controller';
import { SecurityRoutes } from './modules/security.controller';
import { SecurityCentreRoutes } from './modules/compliance/security-centre.controller';
import { OAuthRoutes } from './auth/oauth.controller';
import { PlatformRoutes } from './platform/platform.controller';
import { KeysRoutes } from './platform/keys.controller';

/**
 * Every Express route group, in matching order (an earlier group wins when two paths could match).
 * Security first: sign-in, 2FA, sessions, organization security settings, platform staff sign-in, key rotation.
 */
export const expressRoutes: ControllerRoutes[] = [
  AuthRoutes,
  OAuthRoutes,
  SecurityRoutes,
  SecurityCentreRoutes,
  PlatformRoutes,
  KeysRoutes,
] as ControllerRoutes[];
