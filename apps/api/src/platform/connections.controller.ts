import nodemailer from 'nodemailer';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import { CONNECTION_FIELDS, publicLegal } from '@ubos/shared';
import { encrypt } from '../auth/crypto';
import { mailTransport } from '../auth/mailer';
import { addresses, consoleBase } from '../common/addresses';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { parse } from '../common/errors';
import { ServerSettings, panelSettings, serverValue } from '../common/server-settings';
import { BadRequestException, NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { connectionChecks } from './connection-checks';
import { PlatformGuard } from './console-guard';
import { checkOwnPassword } from './console-password';

/** Per setting: a new value, null to take the console's value out, or left out to keep it. */
const Body = z.object({ values: z.record(z.string().max(60), z.string().trim().max(600).nullable()), currentPassword: z.string().max(200).optional() }).strict();

/** What this server is connected to, for the owner. Only names of settings leave the server, never what is in them. */
export class ConnectionsController {
  constructor(private db: DbService, private settings: ServerSettings) {}

  async list() {
    const p = this.db.platform;
    const [s, push, calling] = await Promise.all([
      p.platformSetting.findUnique({ where: { id: 'default' }, select: { paymentProvider: true, salesTenantId: true, siteLegal: true } }),
      p.platformPushAccount.count({ where: { isActive: true } }),
      p.platformCallingAccount.count({ where: { isActive: true } }),
    ]);
    const panel = panelSettings();
    const from = (name: string) => (panel.has(name) ? 'console' : process.env[name]?.trim() ? 'server' : null);
    return {
      items: connectionChecks({ env: process.env, payment: !!s?.paymentProvider, sales: !!s?.salesTenantId, legal: !!publicLegal(s?.siteLegal), push: push > 0, calling: calling > 0, parts: this.parts() })
        .map((c) => ({ ...c, fields: (Object.hasOwn(CONNECTION_FIELDS, c.key) ? CONNECTION_FIELDS[c.key] : []).map((f) => ({ name: f.name, from: from(f.name) })) })),
    };
  }

  private parts() {
    const a = addresses();
    return [{ label: 'Website', url: a.site }, { label: 'App and portals', url: a.app }, { label: 'Public pages of customers', url: a.pages }, { label: 'Owner panel', url: consoleBase() }];
  }

  /** Saves the keys of one connection. Needs the person's own password: whoever has these keys reads mail and sign-ins. */
  async save(key: string, body: unknown) {
    if (!Object.hasOwn(CONNECTION_FIELDS, key)) throw new NotFoundException({ code: 'CONNECTION_NOT_FOUND', message: 'This connection is not set here' });
    const fields = CONNECTION_FIELDS[key], { values, currentPassword } = parse(Body, body);
    const me = await this.db.platform.platformUser.findUniqueOrThrow({ where: { id: ctx().platformUserId! }, select: { passwordHash: true } });
    await checkOwnPassword(this.db, me.passwordHash, currentPassword);
    const change = new Map<string, string | null>();
    for (const [name, v] of Object.entries(values)) {
      const f = fields.find((x) => x.name === name);
      if (!f) throw new BadRequestException({ code: 'UNKNOWN_SETTING', message: 'This setting does not belong to the connection' });
      if (v === '') continue;
      if (v !== null && !f.match!.test(v)) throw new BadRequestException({ code: 'INVALID_VALUE', message: f.wrong! });
      change.set(name, v);
    }
    if (!change.size) throw new BadRequestException({ code: 'NOTHING_TO_SAVE', message: 'Fill in at least one field' });
    // The password in use goes to the server it was entered for, never to another one.
    if (change.get('SMTP_HOST') && change.get('SMTP_HOST') !== process.env.SMTP_HOST && process.env.SMTP_PASS && !change.has('SMTP_PASS'))
      throw new BadRequestException({ code: 'MAIL_PASSWORD_NEEDED', message: 'Enter the password of the new mail server too' });
    if (key === 'email') await this.tryMail(change);
    await this.db.platform.$transaction(async (tx) => {
      for (const [id, v] of change) {
        if (v === null) await tx.platformServerSetting.deleteMany({ where: { id } });
        else { const valueEnc = encrypt(v); await tx.platformServerSetting.upsert({ where: { id }, create: { id, valueEnc }, update: { valueEnc, updatedAt: new Date() } }); }
      }
      // Names only: a value never goes into the audit log.
      await appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform', entityId: 'default', action: 'platform.connection_saved',
        newValue: { connection: key, saved: [...change].filter(([, v]) => v !== null).map(([n]) => n), removed: [...change].filter(([, v]) => v === null).map(([n]) => n) } });
    });
    await this.settings.load();
    return this.list();
  }

  /** Signs in to the mail server with what would be in use, before anything is saved: a typing mistake must not stop sign-in codes. */
  private async tryMail(change: Map<string, string | null>) {
    const env = Object.fromEntries(CONNECTION_FIELDS.email.map(({ name }) => [name, change.has(name) ? change.get(name) ?? serverValue(name) : process.env[name]]));
    const t = nodemailer.createTransport({ ...mailTransport(env), connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 8_000 });
    try { await t.verify(); } catch {
      throw new BadRequestException({ code: 'MAIL_REFUSED', message: 'The mail server did not accept this. Nothing was saved. Check server, port, SSL, user name and password.' });
    } finally { t.close(); }
  }
}

export const ConnectionsRoutes = controller({ prefix: 'platform/v1/connections', guards: [PlatformGuard], create: (get) => new ConnectionsController(get(DbService), get(ServerSettings)) }, (r, c) => {
  r.get('', { console: 'settings.view' }, () => c.list());
  r.put(':key', { console: 'keys.manage' }, (req) => c.save(param(req, 'key'), req.body));
});
