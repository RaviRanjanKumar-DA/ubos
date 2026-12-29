import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { FILES, fileRefused, FOLDER_LEVELS, type FolderLevel } from '@ubos/shared';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { controller, header, param, query } from '../../http/router';
import { below, file, fileSpace, folder, itemName, myRoots, nameIn, needFileSpace, pathOf, removeKeys, sendFile, setting } from './file-core';

const uuid = z.string().uuid(), Name = z.object({ name: z.string().max(300) }).strict(), Level = z.enum(Object.keys(FOLDER_LEVELS) as [FolderLevel]);
const Shares = z.object({ everyone: z.enum(['view', 'edit']).nullable(), shares: z.array(z.object({ kind: z.enum(['user', 'team', 'role']), refId: uuid, level: Level }).strict()).max(100) }).strict();
const Start = z.object({ name: z.string().max(300), bytes: z.number().int().min(1, 'The file is empty').max(FILES.maxBytes, 'A file can have at most 200 MB'), fileId: uuid.nullable().default(null) }).strict();
const Move = z.object({ folderId: uuid }).strict();
const Settings = z.object({ linksOn: z.boolean(), linkMaxDays: z.number().int().min(1).max(FILES.maxLinkDays) }).strict();

/** Folders and files of the team (8.29). Every request goes through the right in the top folder (file-core.ts). */
export class FilesController {
  constructor(private db: DbService) {}

  /** The top folders, "My files" first, and what the page needs around them. */
  async home() {
    const space = await fileSpace(this.db.platform, tenantId());
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      if (!(await tx.fileFolder.count({ where: { personalOf: me } }))) { const id = randomUUID(); await tx.fileFolder.createMany({ data: [{ id, rootId: id, tenantId: tenantId(), name: 'My files', ownerId: me, personalOf: me }], skipDuplicates: true }); }
      const roots = [...(await myRoots(tx)).values()], ids = roots.map((r) => r.folder.id);
      const [counts, shares, s, recent] = await Promise.all([tx.sharedFile.groupBy({ by: ['rootId'], where: { rootId: { in: ids }, deletedAt: null }, _count: true, _sum: { bytes: true } }), tx.fileShare.groupBy({ by: ['rootId'], where: { rootId: { in: ids } }, _count: true }), setting(tx),
        tx.sharedFile.findMany({ where: { rootId: { in: ids }, deletedAt: null }, orderBy: { changedAt: 'desc' }, take: 8, select: { id: true, name: true, folderId: true, bytes: true, changedAt: true } })]);
      const names = await this.names(tx, roots.map((r) => r.folder.ownerId));
      return {
        folders: roots.map(({ folder: f, level }) => { const c = counts.find((x) => x.rootId === f.id); return { id: f.id, name: f.name, mine: !!f.personalOf, owner: names[f.ownerId] ?? '—', level, files: c?._count ?? 0, bytes: c?._sum.bytes ?? 0, shared: !!f.everyone || shares.some((x) => x.rootId === f.id) }; }).sort((a, b) => Number(b.mine) - Number(a.mine)),
        recent, space, setting: s, canManage: auth().permissions['files.manage'] === 'ORGANIZATION',
      };
    });
  }
  open(id: string) {
    return this.db.tenant(async (tx) => {
      const { folder: f, root, level } = await folder(tx, id, 'view');
      const [path, folders, files] = await Promise.all([pathOf(tx, f), tx.fileFolder.findMany({ where: { parentId: id, deletedAt: null }, orderBy: { name: 'asc' }, take: 1_000, select: { id: true, name: true, createdAt: true } }), tx.sharedFile.findMany({ where: { folderId: id, deletedAt: null }, orderBy: { name: 'asc' }, take: 2_000 })]);
      const [links, names] = await Promise.all([tx.fileLink.groupBy({ by: ['fileId'], where: { fileId: { in: files.map((x) => x.id) }, revokedAt: null, expiresAt: { gt: new Date() } }, _count: true }), this.names(tx, files.map((x) => x.uploadedBy))]);
      return { id, name: f.name, rootId: root.id, mine: !!root.personalOf, level, path: path.map((p) => ({ id: p.id, name: p.name })), folders, files: files.map((x) => ({ id: x.id, name: x.name, bytes: x.bytes, version: x.version, changedAt: x.changedAt, by: names[x.uploadedBy] ?? '—', links: links.find((l) => l.fileId === x.id)?._count ?? 0 })) };
    });
  }
  search(q: unknown) {
    const { text } = parse(z.object({ text: z.string().trim().min(2, 'Type at least 2 letters').max(100) }), q);
    return this.db.tenant(async (tx) => {
      const roots = await myRoots(tx), where = { rootId: { in: [...roots.keys()] }, deletedAt: null, name: { contains: text, mode: 'insensitive' as const } };
      const [folders, files] = await Promise.all([tx.fileFolder.findMany({ where, take: 50, orderBy: { name: 'asc' }, select: { id: true, name: true, rootId: true } }), tx.sharedFile.findMany({ where, take: 100, orderBy: { changedAt: 'desc' }, select: { id: true, name: true, folderId: true, rootId: true, bytes: true, changedAt: true } })]);
      const top = (r: string) => roots.get(r)!.folder.name;
      return { folders: folders.map((f) => ({ id: f.id, name: f.name, top: top(f.rootId) })), files: files.map(({ rootId, ...f }) => ({ ...f, top: top(rootId) })) };
    });
  }

  // ── Folders ──
  createRoot(body: unknown) {
    const name = itemName(parse(Name, body).name);
    return this.db.tenant(async (tx) => {
      rateLimit(`folder-new:${auth().userId}`, 30);
      const id = randomUUID();
      await tx.fileFolder.create({ data: { id, rootId: id, tenantId: tenantId(), name, ownerId: auth().userId } });
      await this.db.audit(tx, { entity: 'file_folder', entityId: id, action: 'files.folder_created', newValue: { name } });
      return { id };
    });
  }
  createIn(parentId: string, body: unknown) {
    const name = itemName(parse(Name, body).name);
    return this.db.tenant(async (tx) => {
      rateLimit(`folder-new:${auth().userId}`, 30);
      const { folder: p } = await folder(tx, parentId, 'edit');
      if ((await pathOf(tx, p)).length >= FILES.depth) throw new BadRequestException({ code: 'TOO_DEEP', message: 'Folders can lie at most 10 deep' });
      return { id: (await tx.fileFolder.create({ data: { tenantId: tenantId(), parentId, rootId: p.rootId, name: await nameIn(tx, parentId, name), ownerId: auth().userId } })).id };
    });
  }
  renameFolder(id: string, body: unknown) {
    const name = itemName(parse(Name, body).name);
    return this.db.tenant(async (tx) => {
      const { folder: f } = await folder(tx, id, 'edit');
      if (!f.parentId) { await folder(tx, id, 'manage'); this.notMine(f.personalOf); }
      await tx.fileFolder.update({ where: { id }, data: { name: f.parentId ? await nameIn(tx, f.parentId, name, id) : name } });
      return { ok: true };
    });
  }
  moveFolder(id: string, body: unknown) {
    const { folderId } = parse(Move, body);
    return this.db.tenant(async (tx) => {
      const { folder: f } = await folder(tx, id, 'edit'), { folder: to } = await folder(tx, folderId, 'edit');
      if (!f.parentId) throw new BadRequestException({ code: 'TOP_FOLDER', message: 'A top folder cannot be put into another one' });
      const sub = await below(tx, f), path = await pathOf(tx, to);
      if (sub.ids.includes(folderId)) throw new BadRequestException({ code: 'INTO_ITSELF', message: 'A folder cannot be put into itself' });
      if (path.length + sub.levels > FILES.depth) throw new BadRequestException({ code: 'TOO_DEEP', message: 'Folders can lie at most 10 deep' });
      if (to.rootId !== f.rootId) { await tx.fileFolder.updateMany({ where: { id: { in: sub.ids } }, data: { rootId: to.rootId } }); await tx.sharedFile.updateMany({ where: { folderId: { in: sub.ids } }, data: { rootId: to.rootId } }); await this.leaving(tx, { folderId: { in: sub.ids } }); }
      await tx.fileFolder.update({ where: { id }, data: { parentId: folderId, name: await nameIn(tx, folderId, f.name, id) } });
      if (to.rootId !== f.rootId) await this.db.audit(tx, { entity: 'file_folder', entityId: id, action: 'files.moved', oldValue: { rootId: f.rootId }, newValue: { name: f.name, rootId: to.rootId } });
      return { ok: true };
    });
  }
  deleteFolder(id: string) {
    return this.db.tenant(async (tx) => {
      const { folder: f } = await folder(tx, id, 'edit');
      if (!f.parentId) { await folder(tx, id, 'manage'); this.notMine(f.personalOf); }
      const { ids } = await below(tx, f), data = { deletedAt: new Date(), trashId: id, deletedBy: auth().userId };
      // What was already in the bin keeps its own entry there.
      await tx.sharedFile.updateMany({ where: { folderId: { in: ids }, deletedAt: null }, data });
      await tx.fileFolder.updateMany({ where: { id: { in: ids }, deletedAt: null }, data });
      await this.db.audit(tx, { entity: 'file_folder', entityId: id, action: 'files.folder_deleted', newValue: { name: f.name } });
      return { ok: true };
    });
  }

  // ── Who may open a top folder ──
  access(id: string) {
    return this.db.tenant(async (tx) => {
      const { folder: f } = await this.top(tx, id);
      const [shares, users, teams, roles] = await Promise.all([tx.fileShare.findMany({ where: { rootId: id }, select: { kind: true, refId: true, level: true } }), tx.user.findMany({ where: { isActive: true, id: { not: f.ownerId } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }), tx.team.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), tx.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })]);
      return { everyone: f.everyone, shares, users, teams, roles, owner: (await this.names(tx, [f.ownerId]))[f.ownerId] ?? '—' };
    });
  }
  share(id: string, body: unknown) {
    const i = parse(Shares, body), refs = (k: string) => [...new Set(i.shares.filter((s) => s.kind === k).map((s) => s.refId))];
    if (new Set(i.shares.map((s) => s.kind + s.refId)).size !== i.shares.length) throw new BadRequestException({ code: 'TWICE', message: 'Somebody is in the list twice' });
    return this.db.tenant(async (tx) => {
      const { folder: f } = await this.top(tx, id);
      const [u, t, r] = await Promise.all([tx.user.count({ where: { id: { in: refs('user') } } }), tx.team.count({ where: { id: { in: refs('team') } } }), tx.role.count({ where: { id: { in: refs('role') } } })]);
      if (u !== refs('user').length || t !== refs('team').length || r !== refs('role').length) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Somebody in the list was not found' });
      const old = await tx.fileShare.findMany({ where: { rootId: id }, select: { kind: true, refId: true, level: true } });
      await tx.fileShare.deleteMany({ where: { rootId: id } });
      await tx.fileShare.createMany({ data: i.shares.map((s) => ({ tenantId: tenantId(), rootId: id, ...s })) });
      await tx.fileFolder.update({ where: { id }, data: { everyone: i.everyone } });
      await this.db.audit(tx, { entity: 'file_folder', entityId: id, action: 'files.folder_shared', oldValue: { everyone: f.everyone, shares: old }, newValue: { name: f.name, everyone: i.everyone, shares: i.shares } });
      await notify(tx, refs('user').filter((x) => !old.some((o) => o.kind === 'user' && o.refId === x)), { type: 'assignment', title: `${auth().name} shared a folder with you: ${f.name}`, link: `/app/files?folder=${id}` });
      return { ok: true };
    });
  }

  // ── Files ──
  /** Announces a file: name, rights and room are checked before anything is sent. */
  async start(folderId: string, body: unknown) {
    rateLimit(`file-upload:${auth().userId}`, 120);
    const i = parse(Start, body), name = itemName(i.name), bad = fileRefused(name);
    if (bad) throw new BadRequestException({ code: 'FILE_REFUSED', message: bad });
    await needFileSpace(this.db.platform, tenantId(), i.bytes);
    return this.db.tenant(async (tx) => {
      await folder(tx, folderId, 'edit');
      if (i.fileId && (await file(tx, i.fileId, 'edit')).file.folderId !== folderId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This file or folder was not found' });
      const u = await tx.fileUpload.create({ data: { tenantId: tenantId(), folderId, fileId: i.fileId, name, bytes: i.bytes, fileKey: `${tenantId()}/files/${randomUUID()}`, userId: auth().userId } });
      return { id: u.id };
    });
  }
  /** One piece (Content-Range). After the last one the file is encrypted and appears in the folder. */
  async piece(id: string, range: string | undefined, req: Request) {
    const m = (range ?? '').match(/^bytes (\d+)-(\d+)\/(\d+)$/), [from, to, total] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, -1, 0];
    const u = await this.db.tenant((tx) => this.mineUpload(tx, id));
    if (total !== u.bytes || to < from || to >= total || to - from + 1 > FILES.chunkBytes) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'This piece does not fit the file' });
    const data = await readBody(req, to - from + 1);
    if (data.length !== to - from + 1) throw new BadRequestException({ code: 'SIZE_MISMATCH', message: 'This piece does not fit the file' });
    const bad = from === 0 ? fileRefused(u.name, data.subarray(0, 16)) : null;
    if (bad) { await this.db.tenant((tx) => tx.fileUpload.deleteMany({ where: { id } })); throw new BadRequestException({ code: 'FILE_REFUSED', message: bad }); }
    const received = await storage.appendPart(u.fileKey, from, data);
    if (received < total) return { received };
    // Only one request may finish an upload.
    if (!(await this.db.tenant((tx) => tx.fileUpload.deleteMany({ where: { id } }))).count) throw new ConflictException({ code: 'ALREADY_DONE', message: 'This file has already arrived' });
    const bytes = await storage.finishPartChunked(u.fileKey);
    try { return await this.db.tenant((tx) => this.arrived(tx, u, bytes)); } catch (e) { await removeKeys([u.fileKey]); throw e; }
  }
  private async arrived(tx: Tx, u: Prisma.FileUploadGetPayload<object>, bytes: number) {
    // The rights are looked at again: the folder may have changed while the file was on its way.
    const { folder: f } = await folder(tx, u.folderId, 'edit'), by = auth().userId, now = new Date();
    if (u.fileId) {
      const { file: old } = await file(tx, u.fileId, 'edit'), number = old.version + 1;
      await tx.sharedFile.update({ where: { id: old.id }, data: { version: number, bytes, uploadedBy: by, changedAt: now } });
      await tx.sharedFileVersion.create({ data: { tenantId: tenantId(), fileId: old.id, number, fileKey: u.fileKey, bytes, uploadedBy: by } });
      const extra = await tx.sharedFileVersion.findMany({ where: { fileId: old.id }, orderBy: { number: 'desc' }, skip: FILES.versions });
      await tx.sharedFileVersion.deleteMany({ where: { id: { in: extra.map((v) => v.id) } } });
      void removeKeys(extra.map((v) => v.fileKey));
      return { received: bytes, fileId: old.id };
    }
    const made = await tx.sharedFile.create({ data: { tenantId: tenantId(), folderId: f.id, rootId: f.rootId, name: await nameIn(tx, f.id, u.name), bytes, uploadedBy: by, versions: { create: { tenantId: tenantId(), number: 1, fileKey: u.fileKey, bytes, uploadedBy: by } } } });
    return { received: bytes, fileId: made.id };
  }
  received(id: string) { return this.db.tenant(async (tx) => ({ received: await storage.partSize((await this.mineUpload(tx, id)).fileKey) })); }
  async stopUpload(id: string) { const u = await this.db.tenant(async (tx) => { const u = await this.mineUpload(tx, id); await tx.fileUpload.delete({ where: { id } }); return u; }); await removeKeys([u.fileKey]); return { ok: true }; }
  private async mineUpload(tx: Tx, id: string) {
    const u = uuid.safeParse(id).success ? await tx.fileUpload.findUnique({ where: { id } }) : null;
    if (!u || u.userId !== auth().userId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This upload was not found. Please start again.' });
    return u;
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const { file: f, level } = await file(tx, id, 'view');
      const versions = await tx.sharedFileVersion.findMany({ where: { fileId: id }, orderBy: { number: 'desc' }, select: { number: true, bytes: true, uploadedBy: true, createdAt: true } }), names = await this.names(tx, versions.map((v) => v.uploadedBy));
      return { id, name: f.name, bytes: f.bytes, version: f.version, folderId: f.folderId, level, versions: versions.map(({ uploadedBy, ...v }) => ({ ...v, by: names[uploadedBy] ?? '—' })) };
    });
  }
  async content(id: string, q: unknown, res: Response) {
    const { version } = parse(z.object({ version: z.coerce.number().int().min(1).optional() }), q);
    const { f, v } = await this.db.tenant(async (tx) => {
      const { file: f } = await file(tx, id, 'view'), v = await tx.sharedFileVersion.findUnique({ where: { fileId_number: { fileId: id, number: version ?? f.version } } });
      if (!v) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This version is no longer kept' });
      return { f, v };
    });
    return sendFile(res, v.fileKey, f.name, v.bytes);
  }
  /** An older version becomes the newest one again; nothing in between is lost. */
  restoreVersion(id: string, body: unknown) {
    const { version } = parse(z.object({ version: z.number().int().min(1) }).strict(), body);
    return this.db.tenant(async (tx) => {
      const { file: f } = await file(tx, id, 'edit'), v = await tx.sharedFileVersion.findUnique({ where: { fileId_number: { fileId: id, number: version } } });
      if (!v) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This version is no longer kept' });
      if (version === f.version) return { ok: true };
      // The entry moves to the top; its content stays where it is.
      await tx.sharedFileVersion.update({ where: { id: v.id }, data: { number: f.version + 1 } });
      await tx.sharedFile.update({ where: { id }, data: { version: f.version + 1, bytes: v.bytes, changedAt: new Date() } });
      await this.db.audit(tx, { entity: 'shared_file', entityId: id, action: 'files.version_restored', newValue: { name: f.name, version } });
      return { ok: true };
    });
  }
  rename(id: string, body: unknown) {
    const name = itemName(parse(Name, body).name), bad = fileRefused(name);
    if (bad) throw new BadRequestException({ code: 'FILE_REFUSED', message: bad });
    return this.db.tenant(async (tx) => { const { file: f } = await file(tx, id, 'edit'); await tx.sharedFile.update({ where: { id }, data: { name: await nameIn(tx, f.folderId, name, id) } }); return { ok: true }; });
  }
  move(id: string, body: unknown) {
    const { folderId } = parse(Move, body);
    return this.db.tenant(async (tx) => {
      const { file: f } = await file(tx, id, 'edit'), { folder: to } = await folder(tx, folderId, 'edit');
      await tx.sharedFile.update({ where: { id }, data: { folderId, rootId: to.rootId, name: await nameIn(tx, folderId, f.name, id) } });
      if (to.rootId !== f.rootId) { await this.leaving(tx, { id }); await this.db.audit(tx, { entity: 'shared_file', entityId: id, action: 'files.moved', oldValue: { rootId: f.rootId }, newValue: { name: f.name, rootId: to.rootId } }); }
      return { ok: true };
    });
  }
  remove(id: string) {
    return this.db.tenant(async (tx) => {
      const { file: f } = await file(tx, id, 'edit');
      await tx.sharedFile.update({ where: { id }, data: { deletedAt: new Date(), trashId: id, deletedBy: auth().userId } });
      await this.db.audit(tx, { entity: 'shared_file', entityId: id, action: 'files.deleted', newValue: { name: f.name } });
      return { ok: true };
    });
  }

  // ── Bin ──
  bin() {
    return this.db.tenant(async (tx) => {
      // Folders deleted as a whole are seen by those who may manage them.
      const live = [...(await myRoots(tx)).values()].filter((r) => r.level !== 'view').map((r) => r.folder.id);
      const [files, folders] = await Promise.all([tx.sharedFile.findMany({ where: { rootId: { in: live }, deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' }, take: 500 }), tx.fileFolder.findMany({ where: { deletedAt: { not: null }, OR: [{ rootId: { in: live } }, { parentId: null, ownerId: auth().userId }] }, orderBy: { deletedAt: 'desc' }, take: 500 })]);
      const tops = [...folders.filter((f) => f.trashId === f.id).map((f) => ({ id: f.id, kind: 'folder' as const, name: f.name, bytes: 0, at: f.deletedAt!, by: f.deletedBy })), ...files.filter((f) => f.trashId === f.id).map((f) => ({ id: f.id, kind: 'file' as const, name: f.name, bytes: f.bytes, at: f.deletedAt!, by: f.deletedBy }))].sort((a, b) => +b.at - +a.at);
      const names = await this.names(tx, tops.map((t) => t.by ?? ''));
      return tops.map(({ by, ...t }) => ({ ...t, by: (by && names[by]) || '—', goesOn: new Date(+t.at + FILES.binDays * 86_400_000) }));
    });
  }
  restore(kind: string, id: string) {
    return this.db.tenant(async (tx) => {
      const back = { deletedAt: null, trashId: null, deletedBy: null };
      if (kind === 'file') {
        const { file: f, root } = await file(tx, id, 'edit', true);
        if (f.trashId !== id || root.deletedAt) throw this.withFolder();
        const at = (await tx.fileFolder.count({ where: { id: f.folderId, deletedAt: null } })) ? f.folderId : f.rootId;
        await tx.sharedFile.update({ where: { id }, data: { ...back, folderId: at, name: await nameIn(tx, at, f.name, id) } });
      } else {
        const { folder: f, root } = await folder(tx, id, 'edit', true);
        if (f.trashId !== id || (f.parentId && root.deletedAt)) throw this.withFolder();
        const at = f.parentId ? ((await tx.fileFolder.count({ where: { id: f.parentId, deletedAt: null } })) ? f.parentId : f.rootId) : null;
        const name = at ? await nameIn(tx, at, f.name, id) : f.name;
        await tx.sharedFile.updateMany({ where: { trashId: id }, data: back });
        await tx.fileFolder.updateMany({ where: { trashId: id }, data: back });
        await tx.fileFolder.update({ where: { id }, data: { parentId: at, name } });
      }
      await this.db.audit(tx, { entity: kind === 'file' ? 'shared_file' : 'file_folder', entityId: id, action: 'files.restored' });
      return { ok: true };
    });
  }
  /** Gone for good, now. */
  async erase(kind: string, id: string) {
    await removeKeys(await this.db.tenant(async (tx) => {
      if (kind === 'file') { if ((await file(tx, id, 'edit', true)).file.trashId !== id) throw this.withFolder(); } else { const { folder: f } = await folder(tx, id, 'edit', true); if (f.trashId !== id) throw this.withFolder(); if (!f.parentId) await folder(tx, id, 'manage', true); }
      // A folder takes along what was in the bin from inside it.
      const inside = kind === 'file' ? [] : (await below(tx, (await tx.fileFolder.findUniqueOrThrow({ where: { id } })))).ids;
      const files = await tx.sharedFile.findMany({ where: { deletedAt: { not: null }, OR: [{ trashId: id }, { folderId: { in: inside } }] }, select: { id: true, versions: { select: { fileKey: true } } } });
      await tx.sharedFile.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
      await tx.fileFolder.deleteMany({ where: { deletedAt: { not: null }, OR: [{ trashId: id }, { id: { in: inside } }] } });
      if (kind !== 'file') await tx.fileShare.deleteMany({ where: { rootId: id } });
      await this.db.audit(tx, { entity: kind === 'file' ? 'shared_file' : 'file_folder', entityId: id, action: 'files.erased', newValue: { files: files.length } });
      return files.flatMap((f) => f.versions.map((v) => v.fileKey));
    }));
    return { ok: true };
  }

  // ── For the administrator ──
  saveSetting(body: unknown) {
    const i = parse(Settings, body);
    return this.db.tenant(async (tx) => { await tx.fileSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...i }, update: i }); await this.db.audit(tx, { entity: 'file_setting', entityId: tenantId(), action: 'files.setting_saved', newValue: i }); return { ok: true }; });
  }
  /** Names and owners of all shared folders, without looking inside. "My files" of a person shows only once they have left. */
  all() {
    return this.db.tenant(async (tx) => {
      const [roots, users, sums] = await Promise.all([tx.fileFolder.findMany({ where: { parentId: null, deletedAt: null }, orderBy: { name: 'asc' }, take: 5_000 }), tx.user.findMany({ select: { id: true, name: true, isActive: true } }), tx.sharedFile.groupBy({ by: ['rootId'], where: { deletedAt: null }, _count: true, _sum: { bytes: true } })]);
      const who = new Map(users.map((u) => [u.id, u]));
      return roots.filter((r) => !r.personalOf || !who.get(r.personalOf)?.isActive).map((r) => { const s = sums.find((x) => x.rootId === r.id); return { id: r.id, name: r.name, owner: who.get(r.ownerId)?.name ?? '—', left: !who.get(r.ownerId)?.isActive, personal: !!r.personalOf, files: s?._count ?? 0, bytes: s?._sum.bytes ?? 0 }; }).filter((r) => !r.personal || r.files);
    });
  }
  /** Makes the administrator the owner. The former owner is told and stays a manager; both is written down. */
  takeOver(id: string) {
    return this.db.tenant(async (tx) => {
      const f = uuid.safeParse(id).success ? await tx.fileFolder.findFirst({ where: { id, parentId: null, deletedAt: null } }) : null, me = auth().userId;
      const owner = f && (await tx.user.findUnique({ where: { id: f.ownerId }, select: { id: true, name: true, isActive: true } }));
      if (!f || (f.personalOf && owner?.isActive)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This file or folder was not found' });
      if (f.ownerId === me) return { ok: true };
      await tx.fileFolder.update({ where: { id }, data: { ownerId: me, personalOf: null, ...(f.personalOf ? { name: `${f.name} (${owner?.name ?? '?'})` } : {}) } });
      if (owner?.isActive) await tx.fileShare.upsert({ where: { rootId_kind_refId: { rootId: id, kind: 'user', refId: owner.id } }, create: { tenantId: tenantId(), rootId: id, kind: 'user', refId: owner.id, level: 'manage' }, update: { level: 'manage' } });
      await tx.fileShare.deleteMany({ where: { rootId: id, kind: 'user', refId: me } });
      await this.db.audit(tx, { entity: 'file_folder', entityId: id, action: 'files.folder_taken_over', oldValue: { ownerId: f.ownerId }, newValue: { name: f.name, ownerId: me } });
      if (owner?.isActive) await notify(tx, [owner.id], { type: 'assignment', title: `${auth().name} took over your folder: ${f.name}`, link: `/app/files?folder=${id}` });
      return { ok: true };
    });
  }

  // ── Helpers ──
  private async top(tx: Tx, id: string) {
    const r = await folder(tx, id, 'manage');
    if (r.folder.parentId) throw new BadRequestException({ code: 'NOT_TOP', message: 'Rights are set on the top folder' });
    this.notMine(r.folder.personalOf);
    return r;
  }
  private notMine(personalOf: string | null) { if (personalOf) throw new ForbiddenException({ code: 'PERSONAL', message: '"My files" is only for you. Make a new folder to share something.' }); }
  private withFolder() { return new ConflictException({ code: 'WITH_FOLDER', message: 'This was deleted together with its folder. Bring the folder back.' }); }
  /** Links to people outside end when a file moves to a folder with other people. */
  private leaving = (tx: Tx, fileIs: Prisma.SharedFileWhereInput) => tx.fileLink.updateMany({ where: { file: fileIs, revokedAt: null }, data: { revokedAt: new Date() } });
  private async names(tx: Tx, ids: string[]) { return Object.fromEntries((await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name])) as Record<string, string>; }
}

const ADMIN = { perm: 'files.manage', minScope: 'ORGANIZATION' } as const, kind = (req: Request) => parse(z.enum(['file', 'folder']), param(req, 'kind'));
/** Routes of FilesController (Express). Everybody signed in has files; the folder decides the rest. */
export const FileRoutes = controller({ prefix: 'api/v1/files', feature: 'svc.files', create: (get) => new FilesController(get(DbService)) }, (r, c) => {
  r.get('', {}, () => c.home());
  r.get('search', {}, (req) => c.search(query(req)));
  r.get('bin', {}, () => c.bin());
  r.put('setting', ADMIN, (req) => c.saveSetting(req.body));
  r.get('all', ADMIN, () => c.all());
  r.post('all/:id/take-over', ADMIN, (req) => c.takeOver(param(req, 'id')));
  r.post('folders', {}, (req) => c.createRoot(req.body));
  r.get('folders/:id', {}, (req) => c.open(param(req, 'id')));
  r.post('folders/:id/folders', {}, (req) => c.createIn(param(req, 'id'), req.body));
  r.patch('folders/:id', {}, (req) => c.renameFolder(param(req, 'id'), req.body));
  r.post('folders/:id/move', {}, (req) => c.moveFolder(param(req, 'id'), req.body));
  r.delete('folders/:id', {}, (req) => c.deleteFolder(param(req, 'id')));
  r.get('folders/:id/access', {}, (req) => c.access(param(req, 'id')));
  r.put('folders/:id/access', {}, (req) => c.share(param(req, 'id'), req.body));
  r.post('folders/:id/uploads', {}, (req) => c.start(param(req, 'id'), req.body));
  r.get('uploads/:id', {}, (req) => c.received(param(req, 'id')));
  r.put('uploads/:id', {}, (req) => c.piece(param(req, 'id'), header(req, 'content-range'), req));
  r.delete('uploads/:id', {}, (req) => c.stopUpload(param(req, 'id')));
  r.get('items/:id', {}, (req) => c.one(param(req, 'id')));
  r.get('items/:id/content', {}, (req, res) => c.content(param(req, 'id'), query(req), res));
  r.patch('items/:id', {}, (req) => c.rename(param(req, 'id'), req.body));
  r.post('items/:id/move', {}, (req) => c.move(param(req, 'id'), req.body));
  r.post('items/:id/restore', {}, (req) => c.restoreVersion(param(req, 'id'), req.body));
  r.delete('items/:id', {}, (req) => c.remove(param(req, 'id')));
  r.post('bin/:kind/:id/restore', {}, (req) => c.restore(kind(req), param(req, 'id')));
  r.delete('bin/:kind/:id', {}, (req) => c.erase(kind(req), param(req, 'id')));
});
