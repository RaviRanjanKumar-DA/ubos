import { Readable } from 'node:stream';
import type { Prisma, PrismaClient, Tx } from '@ubos/database';
import { atLeast, bytesText, FILES, fits, folderLevel, freeName, limitGb, safeItemName, type FolderLevel, type FolderShare } from '@ubos/shared';
import { auth, tenantId } from '../../common/context';
import { storage } from '../../common/storage';
import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { StreamableFile } from '../../http/streamable';

export type Folder = Prisma.FileFolderGetPayload<object>;
export type SharedFileRow = Prisma.SharedFileGetPayload<object>;
export const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const gone = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This file or folder was not found' });

/** The signed-in person as the sharing rules see them: team and the roles that count today. */
export async function viewer(tx: Tx, userId = auth().userId) {
  const now = new Date();
  const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { teamId: true, roles: { where: { AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validTo: null }, { validTo: { gte: now } }] }] }, select: { roleId: true } } } });
  return { userId, teamId: u.teamId, roleIds: [...new Set(u.roles.map((r) => r.roleId))] };
}

/** Every top folder this person may open, with their right in it. */
export async function myRoots(tx: Tx): Promise<Map<string, { folder: Folder; level: FolderLevel }>> {
  const me = await viewer(tx);
  const shares = await tx.fileShare.findMany({ where: { OR: [{ kind: 'user', refId: me.userId }, ...(me.teamId ? [{ kind: 'team', refId: me.teamId }] : []), { kind: 'role', refId: { in: me.roleIds } }] } });
  const roots = await tx.fileFolder.findMany({ where: { parentId: null, deletedAt: null, OR: [{ ownerId: me.userId }, { everyone: { not: null } }, { id: { in: shares.map((s) => s.rootId) } }] }, orderBy: { name: 'asc' }, take: 2_000 });
  const out = new Map<string, { folder: Folder; level: FolderLevel }>();
  for (const f of roots) { const level = folderLevel(f, shares.filter((s) => s.rootId === f.id) as FolderShare[], me); if (level) out.set(f.id, { folder: f, level }); }
  return out;
}
/** The right in one top folder. Somebody who may not look gets the same answer as for a folder that does not exist. */
export async function rootLevel(tx: Tx, rootId: string, need: FolderLevel, userId?: string): Promise<{ root: Folder; level: FolderLevel }> {
  const root = await tx.fileFolder.findUnique({ where: { id: rootId } });
  const level = root ? folderLevel(root, (await tx.fileShare.findMany({ where: { rootId } })) as FolderShare[], await viewer(tx, userId)) : null;
  if (!root || !level) throw gone();
  if (!atLeast(level, need)) throw new ForbiddenException({ code: 'NO_RIGHT', message: need === 'manage' ? 'Only a manager of this folder can do that' : 'You can only look into this folder' });
  return { root, level };
}
export async function folder(tx: Tx, id: string, need: FolderLevel, inBin = false) {
  const f = isId(id) ? await tx.fileFolder.findUnique({ where: { id } }) : null;
  if (!f) throw gone();
  const { root, level } = await rootLevel(tx, f.rootId, need);
  if (!!f.deletedAt !== inBin) throw gone();
  return { folder: f, root, level };
}
export async function file(tx: Tx, id: string, need: FolderLevel, inBin = false) {
  const f = isId(id) ? await tx.sharedFile.findUnique({ where: { id } }) : null;
  if (!f) throw gone();
  const { root, level } = await rootLevel(tx, f.rootId, need);
  if (!!f.deletedAt !== inBin) throw gone();
  return { file: f, root, level };
}

export function itemName(raw: string) {
  const name = safeItemName(raw);
  if (!name) throw new BadRequestException({ code: 'BAD_NAME', message: 'Give it a name' });
  return name;
}
/** Folders and files in one folder never share a name. */
export async function nameIn(tx: Tx, folderId: string, name: string, except?: string) {
  const [a, b] = await Promise.all([tx.fileFolder.findMany({ where: { parentId: folderId, deletedAt: null, id: { not: except } }, select: { name: true } }), tx.sharedFile.findMany({ where: { folderId, deletedAt: null, id: { not: except } }, select: { name: true } })]);
  return freeName(name, [...a, ...b].map((x) => x.name));
}
/** From the top folder down to this one. */
export async function pathOf(tx: Tx, f: Folder): Promise<Folder[]> {
  const path = [f];
  while (path[0].parentId && path.length <= FILES.depth + 1) { const up = await tx.fileFolder.findUnique({ where: { id: path[0].parentId } }); if (!up) break; path.unshift(up); }
  return path;
}
/** This folder and everything below it, level by level. */
export async function below(tx: Tx, f: Folder): Promise<{ ids: string[]; levels: number }> {
  const all = await tx.fileFolder.findMany({ where: { rootId: f.rootId }, select: { id: true, parentId: true } }), ids = [f.id];
  let row = [f.id], levels = 0;
  while (row.length && levels <= FILES.depth + 1) { row = all.filter((x) => x.parentId && row.includes(x.parentId)).map((x) => x.id); ids.push(...row); levels++; }
  return { ids, levels };
}

/** Room of one organization; every kept version and the bin count. `p` is the platform connection, so the organization is named. */
export async function fileSpace(p: PrismaClient, tenant: string) {
  const [t, s, sum] = await Promise.all([p.tenant.findUniqueOrThrow({ where: { id: tenant }, select: { filesLimitGb: true } }), p.platformSetting.findUnique({ where: { id: 'default' }, select: { filesLimitGb: true } }), p.sharedFileVersion.aggregate({ where: { tenantId: tenant }, _sum: { bytes: true } })]);
  return { usedBytes: Number(sum._sum.bytes ?? 0), limitGb: limitGb(t.filesLimitGb, s?.filesLimitGb) };
}
export async function needFileSpace(p: PrismaClient, tenant: string, bytes: number) {
  const [s, coming, free] = await Promise.all([fileSpace(p, tenant), p.fileUpload.aggregate({ where: { tenantId: tenant }, _sum: { bytes: true } }), storage.freeBytes()]);
  if (!fits(s.usedBytes + Number(coming._sum.bytes ?? 0), bytes, s.limitGb)) throw new BadRequestException({ code: 'FILE_SPACE_FULL', message: `No room for this file: your licence includes ${bytesText(s.limitGb! * 1024 ** 3)} for shared files. Empty the bin, or ask UBOS for more space.` });
  if (free !== null && free - bytes < FILES.keepFree) throw new BadRequestException({ code: 'SERVER_FULL', message: 'There is no room on the server right now. Please try again later.' });
}

/** Everything of these files on the disk goes; the rows go with the caller. */
export async function removeKeys(keys: string[]) { for (const k of keys) { await storage.remove(k).catch(() => undefined); await storage.dropPart(k).catch(() => undefined); } }

/** Sends a stored file piece by piece, always as a download that no browser runs or keeps. */
export function sendFile(res: { setHeader(k: string, v: string): unknown }, key: string, name: string, bytes: number) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  const step = 1024 * 1024;
  async function* pieces() { for (let at = 0; at < bytes; at += step) yield await storage.readRange(key, at, Math.min(bytes, at + step) - 1); }
  const ascii = name.normalize('NFKD').replace(/[^\w.\- ()]+/g, '_') || 'file';
  return new StreamableFile(Readable.from(pieces()), { type: 'application/octet-stream', length: bytes, disposition: `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` });
}
export const setting = async (tx: Tx) => (await tx.fileSetting.findUnique({ where: { tenantId: tenantId() }, select: { linksOn: true, linkMaxDays: true } })) ?? { linksOn: true, linkMaxDays: 30 };
