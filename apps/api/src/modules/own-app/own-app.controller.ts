import type { Request, Response } from 'express';
import { z } from 'zod';
import type { PortalSetting } from '@prisma/client';
import { portalColor } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { encrypt, keyedHash, randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { tenantFeatures } from '../../common/auth-for';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { readUpload } from '../../common/read-upload';
import { storage } from '../../common/storage';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, header, param } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { asTenantWith } from '../integration-runtime';
import { MessagingService } from '../messaging/messaging.service';
import { PortalController } from '../portal/portal.controller';
import { newsFor } from './news';
import { pushAddress, pushKeys } from './web-push';
import { appBase } from '../../common/addresses';

const Settings = z.object({ enabled: z.boolean(), name: z.string().trim().min(2, 'Enter a name').max(30) }).strict();
const Message = z.object({ title: z.string().trim().min(2, 'Enter a title').max(60), body: z.string().trim().min(2, 'Write a message').max(500), workspaceId: z.string().uuid().nullable().optional() }).strict();
const DAY_MS = 86_400_000, NEWS_DAYS = 90, PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const off = () => new NotFoundException({ code: 'APP_OFF', message: 'This app is not available' });

/** The portal as an app under the business's own name and logo (8.35): settings, icon, and messages to customers. */
export class OwnAppController {
  constructor(private db: DbService) {}

  get() {
    return this.db.tenant(async (tx) => {
      const s = await tx.portalSetting.findFirst(), live = { revokedAt: null, expiresAt: { gt: new Date() } };
      const [apps, phones, messages, workspaces] = await Promise.all([
        tx.portalSession.findMany({ where: { ...live, appSeenAt: { not: null } }, distinct: ['customerId'], select: { customerId: true } }), tx.portalDevice.count(),
        tx.portalMessage.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }), tx.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      ]);
      const people = new Map((await tx.user.findMany({ where: { id: { in: messages.map((m) => m.createdById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return {
        portalOn: !!s?.isEnabled, enabled: !!s?.appEnabled, name: s?.appName ?? ctx().tenant!.name.slice(0, 30), hasIcon: !!s?.appIconKey && !!s.appIconSmallKey, hasLogo: !!s?.logoKey, color: portalColor(s?.brandColor ?? '#0f5c4c'),
        url: `${appBase()}/portal/${ctx().tenant!.slug}`, apps: apps.length, phones, workspaces,
        messages: messages.map((m) => ({ id: m.id, title: m.title, body: m.body, line: workspaces.find((w) => w.id === m.workspaceId)?.name ?? null, by: people.get(m.createdById) ?? null, createdAt: m.createdAt, withdrawnAt: m.withdrawnAt })),
      };
    });
  }
  save(body: unknown) {
    const input = parse(Settings, body);
    return this.db.tenant(async (tx) => {
      const s = await this.setting(tx);
      if (input.enabled && !s.isEnabled) throw new BadRequestException({ code: 'PORTAL_OFF', message: 'Switch the customer portal on first' });
      if (input.enabled && !(s.appIconKey && s.appIconSmallKey)) throw new BadRequestException({ code: 'NO_ICON', message: 'The app needs an icon first' });
      await tx.portalSetting.update({ where: { id: s.id }, data: { appEnabled: input.enabled, appName: input.name, updatedById: auth().userId } });
      await this.db.audit(tx, { entity: 'portal', entityId: s.id, action: 'own_app.saved', oldValue: { enabled: s.appEnabled, name: s.appName }, newValue: input });
      return { ok: true };
    });
  }
  /** Both sizes a phone needs. The page draws them from the logo or the first letter; here only a square PNG gets through. */
  async icon(size: string, req: Request) {
    const px = size === '512' ? 512 : size === '192' ? 192 : 0;
    if (!px) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const data = await readUpload(req, 1024 * 1024);
    if (data.length < 33 || !data.subarray(0, 8).equals(PNG) || data.readUInt32BE(16) !== px || data.readUInt32BE(20) !== px) throw new BadRequestException({ code: 'BAD_ICON', message: `The icon must be a PNG of ${px} × ${px}` });
    const field = px === 512 ? 'appIconKey' : 'appIconSmallKey', old = await this.db.tenant((tx) => this.setting(tx)), key = `${tenantId()}/portal/app-${px}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    await this.db.tenant(async (tx) => {
      await tx.portalSetting.update({ where: { id: old.id }, data: { [field]: key } });
      if (px === 512) await this.db.audit(tx, { entity: 'portal', entityId: old.id, action: 'own_app.icon_changed', newValue: { bytes: data.length } });
    });
    if (old[field]) await storage.remove(old[field]).catch(() => undefined);
    return { ok: true };
  }
  send(body: unknown) {
    const input = parse(Message, body);
    rateLimit(`own-app-message:${tenantId()}`, 5);
    return this.db.tenant(async (tx) => {
      const s = await this.setting(tx);
      if (!s.isEnabled || !s.appEnabled) throw new BadRequestException({ code: 'APP_OFF', message: 'Switch the app on first' });
      if (input.workspaceId && !(await tx.workspace.findFirst({ where: { id: input.workspaceId, isArchived: false } }))) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Unknown business line' });
      const m = await tx.portalMessage.create({ data: { tenantId: tenantId(), title: input.title, body: input.body, workspaceId: input.workspaceId ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'portal_message', entityId: m.id, action: 'own_app.message_sent', newValue: input });
      return { id: m.id };
    });
  }
  withdraw(id: string) {
    return this.db.tenant(async (tx) => {
      const n = z.string().uuid().safeParse(id).success ? (await tx.portalMessage.updateMany({ where: { id, withdrawnAt: null }, data: { withdrawnAt: new Date() } })).count : 0;
      if (!n) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message not found' });
      await this.db.audit(tx, { entity: 'portal_message', entityId: id, action: 'own_app.message_withdrawn' });
      return { ok: true };
    });
  }
  private async setting(tx: Tx) {
    const s = await tx.portalSetting.findFirst();
    if (!s) throw new BadRequestException({ code: 'SAVE_SETTINGS_FIRST', message: 'Save the portal settings first' });
    return s;
  }
}

/** What the customer's phone asks for. */
class PortalApp {
  constructor(private db: DbService, private portal: PortalController) {}
  private open<T>(org: string, fn: (tx: Tx, s: PortalSetting, name: string) => Promise<T>) {
    return asTenantWith('svc.ownapp', this.db, org, (t) => this.db.tenant(async (tx) => {
      const s = await tx.portalSetting.findFirst();
      if (!s?.isEnabled || !s.appEnabled || !s.appIconKey || !s.appIconSmallKey) throw off();
      return fn(tx, s, s.appName ?? t.name);
    }));
  }
  private mine<T>(req: Request, fn: (tx: Tx, x: { customerId: string; sessionId: string; s: PortalSetting }) => Promise<T>) {
    const authz = header(req, 'authorization');
    return this.portal.asCustomer(param(req, 'org'), authz, async (tx, customerId) => {
      const s = await tx.portalSetting.findFirstOrThrow(), me = await tx.portalSession.findUniqueOrThrow({ where: { tokenHash: sha256(authz!.slice(7).trim()) }, select: { id: true } });
      if (!s.appEnabled || !(await tenantFeatures(tx)).features.has('svc.ownapp')) throw off();
      return fn(tx, { customerId, sessionId: me.id, s });
    });
  }

  look(org: string) { return this.open(org, async (_tx, s, name) => ({ name, title: s.title, color: portalColor(s.brandColor), icon: s.appIconKey!.slice(-8), pushKey: (await pushKeys(this.db.platform)).publicKey })); }
  async icon(org: string, size: string, res: Response) {
    const key = await this.open(org, async (_tx, s) => (size === '512' ? s.appIconKey : size === '192' ? s.appIconSmallKey : null));
    if (!key) throw off();
    res.setHeader('Content-Type', 'image/png'); res.setHeader('Cache-Control', 'public, max-age=86400'); res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(await storage.get(key));
  }
  news(req: Request) { return this.mine(req, async (tx, { customerId, s }) => { const c = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { createdAt: true } }), first = new Date(Date.now() - NEWS_DAYS * DAY_MS); return newsFor(tx, customerId, s, c.createdAt > first ? c.createdAt : first, 50); }); }
  opened(req: Request) { return this.mine(req, async (tx, { sessionId }) => { await tx.portalSession.update({ where: { id: sessionId }, data: { appSeenAt: new Date() } }); return { ok: true }; }); }
  async subscribe(req: Request) {
    const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }).strict(), req.body), address = pushAddress(endpoint);
    if (!address) throw new BadRequestException({ code: 'BAD_ADDRESS', message: 'This browser cannot get notifications from here' });
    return this.mine(req, async (tx, { sessionId }) => {
      rateLimit(`own-app-push:${sessionId}`, 20);
      const secret = randomToken(32), endpointHash = keyedHash(`push:${address}`), data = { endpointHash, endpointEnc: encrypt(address), secretHash: sha256(secret), pushedAt: new Date(), shownAt: new Date() };
      // One phone belongs to whoever signed in on it last.
      await tx.portalDevice.deleteMany({ where: { endpointHash, sessionId: { not: sessionId } } });
      await tx.portalDevice.upsert({ where: { sessionId }, create: { ...data, tenantId: tenantId(), sessionId }, update: data });
      return { secret };
    });
  }
  unsubscribe(req: Request) { return this.mine(req, async (tx, { sessionId }) => { await tx.portalDevice.deleteMany({ where: { sessionId } }); return { ok: true }; }); }
  /** Asked by the sleeping app after a push, with its own secret. Each piece of news is given out once. */
  waiting(org: string, authz: string | undefined, ip: string) {
    rateLimit(`own-app-waiting:${ip}`, 600); // many phones share one address of a mobile network
    const secret = authz?.startsWith('Device ') ? authz.slice(7).trim() : '';
    return this.open(org, async (tx, s, name) => {
      const d = secret ? await tx.portalDevice.findUnique({ where: { secretHash: sha256(secret) } }) : null, me = d && (await tx.portalSession.findUnique({ where: { id: d.sessionId } }));
      if (!d || !me || me.revokedAt || me.expiresAt < new Date()) throw off();
      const now = new Date(), old = new Date(now.getTime() - DAY_MS), c = await tx.customer.findUnique({ where: { id: me.customerId }, select: { id: true, mergedIntoId: true, erasedAt: true } });
      if (!c || c.erasedAt) throw off();
      const news = await newsFor(tx, c.mergedIntoId ?? c.id, s, d.shownAt > old ? d.shownAt : old, 5);
      await tx.portalDevice.update({ where: { id: d.id }, data: { shownAt: now } });
      return { name, news: news.map((n) => ({ id: n.id, title: n.title, body: n.body.slice(0, 200), tab: n.tab })) };
    });
  }
}

const ADMIN = { perm: 'portal.manage', minScope: 'ORGANIZATION' } as const, OK = { status: 200 } as const;
export const OwnAppRoutes = controller({ prefix: 'api/v1/own-app', feature: 'svc.ownapp', create: (get) => new OwnAppController(get(DbService)) }, (r, c) => {
  r.get('', ADMIN, () => c.get());
  r.put('', ADMIN, (req) => c.save(req.body));
  r.post('icon/:size', { ...ADMIN, ...OK }, (req) => c.icon(param(req, 'size'), req));
  r.post('messages', ADMIN, (req) => c.send(req.body));
  r.post('messages/:id/withdraw', { ...ADMIN, ...OK }, (req) => c.withdraw(param(req, 'id')));
});
export const PortalAppRoutes = controller({ prefix: 'portal/v1/:org/app', create: (get) => new PortalApp(get(DbService), new PortalController(get(DbService), get(Mailer), get(MessagingService))) }, (r, c) => {
  r.get('', {}, (req) => c.look(param(req, 'org')));
  r.get('icon/:size', {}, (req, res) => c.icon(param(req, 'org'), param(req, 'size'), res));
  r.get('news', {}, (req) => c.news(req));
  r.post('opened', OK, (req) => c.opened(req));
  r.put('push', {}, (req) => c.subscribe(req));
  r.delete('push', {}, (req) => c.unsubscribe(req));
  r.get('waiting', {}, (req) => c.waiting(param(req, 'org'), header(req, 'authorization'), req.ip as string));
});
