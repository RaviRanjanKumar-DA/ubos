import { FILES, fileRefused, previewType, type FolderLevel, type FolderShare } from '@ubos/shared';
import { api, apiChunk } from './api';
import { apiKey, useQueryClient } from './query';
import { saveBlob } from './services';

/** Shared files and folders (8.29): the API path, what comes back, sending and opening files. */
export const FILES_API = '/api/v1/files';
export const files = <T = { ok: boolean }>(path: string, method = 'POST', body?: unknown) => api<T>(FILES_API + path, { method, noWorkspace: true, ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? {} }) });

export interface FileSettings { linksOn: boolean; linkMaxDays: number }
export interface TopFolder { id: string; name: string; mine: boolean; owner: string; level: FolderLevel; files: number; bytes: number; shared: boolean }
export interface FilesHome { folders: TopFolder[]; recent: { id: string; name: string; folderId: string; bytes: number; changedAt: string }[]; space: { usedBytes: number; limitGb: number | null }; setting: FileSettings; canManage: boolean }
export interface FileRow { id: string; name: string; bytes: number; version: number; changedAt: string; by: string; links: number }
export interface FolderView { id: string; name: string; rootId: string; mine: boolean; level: FolderLevel; path: { id: string; name: string }[]; folders: { id: string; name: string; createdAt: string }[]; files: FileRow[] }
export interface Found { folders: { id: string; name: string; top: string }[]; files: { id: string; name: string; folderId: string; bytes: number; changedAt: string; top: string }[] }
export interface FileDetail { id: string; name: string; bytes: number; version: number; folderId: string; level: FolderLevel; versions: { number: number; bytes: number; createdAt: string; by: string }[] }
export interface Access { everyone: 'view' | 'edit' | null; shares: FolderShare[]; users: Named[]; teams: Named[]; roles: Named[]; owner: string }
export interface Named { id: string; name: string }
export interface LinkRow { id: string; note: string | null; password: boolean; locked: boolean; expiresAt: string; downloads: number; lastAt: string | null }
export interface BinRow { id: string; kind: 'file' | 'folder'; name: string; bytes: number; at: string; by: string; goesOn: string }
export interface AdminFolder { id: string; name: string; owner: string; left: boolean; personal: boolean; files: number; bytes: number }
export type Say = (m: { kind: 'notice' | 'error'; text: string } | null) => void;

/**
 * Call after any change: every folder, list and count on the screen is read again, and the others when they are next opened.
 * `leaving`: the page is about to change, so nothing on this one is read again. `gone`: the file whose window closes.
 */
export function useFilesChanged() {
  const qc = useQueryClient(), pathAt = apiKey('').length - 1;
  return ({ leaving = false, gone }: { leaving?: boolean; gone?: string } = {}) => {
    const ours = (q: { queryKey: readonly unknown[] }) => q.queryKey[0] === 'api' && String(q.queryKey[pathAt]).startsWith(FILES_API);
    void qc.invalidateQueries({ refetchType: 'none', predicate: ours });
    if (!leaving) void qc.refetchQueries({ type: 'active', predicate: (q) => ours(q) && !(gone && String(q.queryKey[pathAt]).includes(gone)) });
  };
}

/** Sends one file in 4 MB pieces. A piece that fails is tried again from where the server stands. */
export async function sendFile(folderId: string, file: File, fileId: string | null, onProgress: (pct: number) => void, signal: AbortSignal) {
  const bad = fileRefused(file.name, new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (bad) throw new Error(bad);
  const { id } = await files<{ id: string }>(`/folders/${folderId}/uploads`, 'POST', { name: file.name, bytes: file.size, fileId });
  let at = 0, tries = 0;
  while (at < file.size) {
    if (signal.aborted) { await files(`/uploads/${id}`, 'DELETE').catch(() => undefined); return false; }
    const end = Math.min(file.size, at + FILES.chunkBytes) - 1;
    try {
      const r = await apiChunk<{ received: number; fileId?: string }>(`${FILES_API}/uploads/${id}`, file.slice(at, end + 1), 'application/octet-stream', `bytes ${at}-${end}/${file.size}`);
      at = r.received; tries = 0;
      onProgress(Math.floor((at / file.size) * 100));
      if (r.fileId) break;
    } catch (e) {
      const status = (e as { status?: number }).status ?? 0;
      if ((status >= 400 && status < 500 && status !== 429) || ++tries > 4) { await files(`/uploads/${id}`, 'DELETE').catch(() => undefined); throw e; }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** tries));
      at = (await files<{ received: number }>(`/uploads/${id}`, 'GET').catch(() => ({ received: at }))).received;
    }
  }
  return true;
}

const content = (id: string, version?: number) => api<Blob>(`${FILES_API}/items/${id}/content${version ? `?version=${version}` : ''}`, { noWorkspace: true });
export const downloadShared = async (id: string, name: string, version?: number) => saveBlob(await content(id, version), name);
/** Bigger files are only downloaded, a browser tab should not hold them. */
export const PREVIEW_MAX = 50 * 1024 * 1024;
export const canPreview = (name: string, bytes: number) => !!previewType(name) && bytes <= PREVIEW_MAX;
/** The type comes from our own short list, never from the file, so nothing in it can run. */
export const previewBlob = async (id: string, name: string) => new Blob([await content(id)], { type: previewType(name)! });
