import { publicLegal } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { controller } from '../http/router';
import { connectionChecks } from './connection-checks';
import { PlatformGuard } from './console-guard';

/** What this server is connected to, for the owner. Only names of settings leave the server, never what is in them. */
export class ConnectionsController {
  constructor(private db: DbService) {}

  async list() {
    const p = this.db.platform;
    const [s, push, calling] = await Promise.all([
      p.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true, salesTenantId: true, siteLegal: true } }),
      p.platformPushAccount.count({ where: { isActive: true } }),
      p.platformCallingAccount.count({ where: { isActive: true } }),
    ]);
    return { items: connectionChecks({ env: process.env, payment: !!s?.paymentProvider, sales: !!s?.salesTenantId, legal: !!publicLegal(s?.siteLegal), push: push > 0, calling: calling > 0 }) };
  }
}

export const ConnectionsRoutes = controller({ prefix: 'platform/v1/connections', guards: [PlatformGuard], create: (get) => new ConnectionsController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'settings.view' }, () => c.list());
});
