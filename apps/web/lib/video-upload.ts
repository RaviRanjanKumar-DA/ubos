import { api, apiChunk } from './api';

const PIECE = 4 * 1024 * 1024;
export const VIDEO_FILES = 'video/mp4,video/webm,video/quicktime';

/** Sends a class video in 4 MB pieces; an interrupted upload continues where it stopped. */
export async function uploadVideo(id: string, file: File, onProgress: (pct: number) => void) {
  const state = await api<{ status: string; received: number }>(`/api/v1/videos/${id}/file`);
  let at = state.status === 'ready' ? file.size : state.received;
  while (at < file.size) {
    const end = Math.min(file.size, at + PIECE) - 1;
    const r = await apiChunk<{ status: string; received: number }>(`/api/v1/videos/${id}/file`, file.slice(at, end + 1), file.type, `bytes ${at}-${end}/${file.size}`);
    at = r.received;
    onProgress(Math.floor((at / file.size) * 100));
    if (r.status === 'ready') break;
  }
}
