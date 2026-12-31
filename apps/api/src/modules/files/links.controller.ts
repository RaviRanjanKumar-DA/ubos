import type { Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Tx } from '@ubos/database';
import { FILES } from '@ubos/shared';
import { randomToken, sha256 } from '../../auth/crypto';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { file, rootLevel, sendFile, setting } from './file-core';
import { pagesBase } from '../../common/addresses';

const New = z.object({ note: z.string().trim().max(120).nullable().default(null), days: z.number().int().min(1).max(FILES.maxLinkDays).optional(), password: z.string().min(6, 'The password needs at least 6 characters').max(72).nullable().default(null) }).strict();

/** Links to one file for people outside (8.29): made by whoever may change the file. */
export class FileLinksController {
  constructor(private db: DbService) {}

  list(fileId: string) {
    return this.db.tenant(async (tx) => {
      await file(tx, fileId, 'edit');
      const [rows, s] = await Promise.all([tx.fileLink.findMany({ where: { fileId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 50 }), setting(tx)]);
      return { links: rows.map((l) => ({ id: l.id, note: l.note, password: !!l.passwordHash, locked: l.tries >= FILES.passwordTries, expiresAt: l.expiresAt, downloads: l.downloads, lastAt: l.lastAt })), setting: s };
    });
  }
  /** The address is shown once: only its fingerprint is kept. */
  async create(fileId: string, body: unknown) {
    rateLimit(`file-link:${auth().userId}`, 20);
    const i = parse(New, body), token = randomToken(32), passwordHash = i.password ? await bcrypt.hash(i.password, 10) : null;
    return this.db.tenant(async (tx) => {
      const { file: f } = await file(tx, fileId, 'edit'), s = await setting(tx);
      if (!s.linksOn) throw new ForbiddenException({ code: 'LINKS_OFF', message: 'Your administrator has switched off links for people outside' });
      const days = i.days ?? Math.min(FILES.linkDays, s.linkMaxDays);
      if (days > s.linkMaxDays) throw new BadRequestException({ code: 'TOO_LONG', message: `A link can work for at most ${s.linkMaxDays} days here` });
      const l = await tx.fileLink.create({ data: { tenantId: tenantId(), fileId, tokenHash: sha256(token), note: i.note || null, passwordHash, expiresAt: new Date(Date.now() + days * 86_400_000), createdBy: auth().userId } });
      await this.db.audit(tx, { entity: 'shared_file', entityId: fileId, action: 'files.link_made', newValue: { name: f.name, note: i.note, days, password: !!passwordHash } });
      return { id: l.id, url: `${pagesBase()}/files/${encodeURIComponent(ctx().tenant!.slug)}/${token}` };
    });
  }
  end(id: string) {
    return this.db.tenant(async (tx) => {
      const l = z.string().uuid().safeParse(id).success ? await tx.fileLink.findUnique({ where: { id } }) : null;
      if (!l) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This link was not found' });
      await file(tx, l.fileId, 'edit');
      await tx.fileLink.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.db.audit(tx, { entity: 'shared_file', entityId: l.fileId, action: 'files.link_ended', newValue: { note: l.note } });
      return { ok: true };
    });
  }
}

/** The page a stranger opens. A right password gives a ticket for ten minutes, so the password never stands in an address. */
export class PublicFilesController {
  private tickets = new Map<string, { linkId: string; until: number }>();
  constructor(private db: DbService) {}

  view(org: string, token: string, ip: string) {
    return asTenantWith('svc.files', this.db, org, (t) => {
      rateLimit(`file-link-view:${t.id}:${ip}`, 60);
      return this.db.tenant(async (tx) => { const l = await this.find(tx, token); return { organization: t.name, name: l.file.name, bytes: l.file.bytes, expiresAt: l.expiresAt, password: !!l.passwordHash }; });
    });
  }
  ticket(org: string, token: string, body: unknown, ip: string) {
    return asTenantWith('svc.files', this.db, org, async (t) => {
      rateLimit(`file-link-open:${t.id}:${ip}`, 20);
      const { password } = parse(z.object({ password: z.string().max(200).default('') }).strict(), body ?? {});
      const l = await this.db.tenant(async (tx) => {
        const l = await this.find(tx, token);
        // The try is counted before the password is looked at, so many at once do not get more tries.
        if (l.passwordHash && !(await tx.fileLink.updateMany({ where: { id: l.id, tries: { lt: FILES.passwordTries } }, data: { tries: { increment: 1 } } })).count) throw new ConflictException({ code: 'LINK_LOCKED', message: 'Too many wrong passwords. Please ask for a new link.' });
        return l;
      });
      if (l.passwordHash) {
        if (!(await bcrypt.compare(password, l.passwordHash))) throw new HttpException({ code: 'WRONG_PASSWORD', message: 'This password is not right' }, 403);
        await this.db.tenant((tx) => tx.fileLink.update({ where: { id: l.id }, data: { tries: 0 } }));
      }
      const now = Date.now(), key = randomToken(32);
      for (const [k, v] of this.tickets) if (v.until < now) this.tickets.delete(k);
      if (this.tickets.size > 20_000) throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many requests. Please try again in a few minutes.' }, 429);
      this.tickets.set(key, { linkId: l.id, until: now + 10 * 60_000 });
      return { ticket: key };
    });
  }
  content(org: string, token: string, q: unknown, ip: string, res: Response) {
    return asTenantWith('svc.files', this.db, org, async (t) => {
      rateLimit(`file-link-get:${t.id}:${ip}`, 30);
      const { ticket } = parse(z.object({ ticket: z.string().max(100) }), q), k = this.tickets.get(ticket);
      const { l, v } = await this.db.tenant(async (tx) => {
        const l = await this.find(tx, token);
        if (!k || k.until < Date.now() || k.linkId !== l.id) throw new ForbiddenException({ code: 'TICKET_OVER', message: 'Please open the link again' });
        const v = await tx.sharedFileVersion.findUniqueOrThrow({ where: { fileId_number: { fileId: l.fileId, number: l.file.version } } });
        await tx.fileLink.update({ where: { id: l.id }, data: { downloads: { increment: 1 }, lastAt: new Date() } });
        await this.db.audit(tx, { entity: 'shared_file', entityId: l.fileId, action: 'files.link_download', newValue: { name: l.file.name, note: l.note }, actorType: 'customer' });
        return { l, v };
      });
      return sendFile(res, v.fileKey, l.file.name, v.bytes);
    });
  }
  /** Works only while the file is there, links are allowed, and the person who made the link still works here and may still change the file. */
  private async find(tx: Tx, token: string) {
    const l = /^[A-Za-z0-9_-]{20,80}$/.test(token) ? await tx.fileLink.findUnique({ where: { tokenHash: sha256(token) }, include: { file: true } }) : null;
    const ok = l && !l.revokedAt && l.expiresAt > new Date() && !l.file.deletedAt && (await setting(tx)).linksOn && (await tx.user.count({ where: { id: l.createdBy, isActive: true } })) && (await rootLevel(tx, l.file.rootId, 'edit', l.createdBy).then(() => true, () => false));
    if (!ok) throw new NotFoundException({ code: 'LINK_NOT_FOUND', message: 'This link no longer works. Please ask for a new one.' });
    return l;
  }
}

export const FileLinkRoutes = controller({ prefix: 'api/v1/files', feature: 'svc.files', create: (get) => new FileLinksController(get(DbService)) }, (r, c) => {
  r.get('items/:id/links', {}, (req) => c.list(param(req, 'id')));
  r.post('items/:id/links', {}, (req) => c.create(param(req, 'id'), req.body));
  r.delete('links/:id', {}, (req) => c.end(param(req, 'id')));
});
export const PublicFileRoutes = controller({ prefix: 'public/files/:org/:token', create: (get) => new PublicFilesController(get(DbService)) }, (r, c) => {
  r.get('', {}, (req) => c.view(param(req, 'org'), param(req, 'token'), req.ip as string));
  r.post('', { status: 200 }, (req) => c.ticket(param(req, 'org'), param(req, 'token'), req.body, req.ip as string));
  r.get('content', {}, (req, res) => c.content(param(req, 'org'), param(req, 'token'), query(req), req.ip as string, res));
});
