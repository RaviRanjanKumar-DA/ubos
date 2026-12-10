import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { dirname, join, resolve } from 'path';

/**
 * File storage for recordings and attachments. Files are encrypted (AES-256-GCM, the organization data key) before
 * they touch the disk. Local disk now (STORAGE_DIR, default ./storage next to the API); an S3 / MinIO driver plugs in
 * behind the same three calls when UBOS is hosted.
 */
const CHUNK = 1024 * 1024;
const ROOT = () => resolve(process.env.STORAGE_DIR ?? join(process.cwd(), 'storage'));
const key = () => Buffer.from(process.env.ENCRYPTION_KEY ?? '', 'hex');
const safe = (k: string) => {
  if (!/^[A-Za-z0-9/_.-]+$/.test(k) || k.includes('..')) throw new Error('Invalid storage key');
  return join(ROOT(), k);
};

export const storage = {
  async put(k: string, data: Buffer) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key(), iv);
    const enc = Buffer.concat([c.update(data), c.final()]);
    const file = safe(k);
    await fs.mkdir(dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.concat([Buffer.from('UB1'), iv, c.getAuthTag(), enc]));
  },
  async get(k: string): Promise<Buffer> {
    const raw = await fs.readFile(safe(k));
    if (raw.subarray(0, 3).toString() !== 'UB1') throw new Error('Unknown file format');
    const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(3, 15));
    d.setAuthTag(raw.subarray(15, 31));
    return Buffer.concat([d.update(raw.subarray(31)), d.final()]);
  },
  async remove(k: string) { await fs.rm(safe(k), { force: true }); },

  /** Resumable uploads: chunks go to a temporary (unencrypted, private) part file until complete. */
  async appendPart(k: string, offset: number, chunk: Buffer) {
    const file = `${safe(k)}.part`;
    await fs.mkdir(dirname(file), { recursive: true });
    const size = await fs.stat(file).then((s) => s.size).catch(() => 0);
    if (offset !== size) return size; // out of order: tell the client where to continue
    await fs.appendFile(file, chunk);
    return size + chunk.length;
  },
  async partSize(k: string) { return fs.stat(`${safe(k)}.part`).then((s) => s.size).catch(() => 0); },
  /**
   * Large files (class videos): the finished part file is encrypted in 1 MB chunks, each with its own IV and tag
   * ("UB2"), so a byte range can be read without decrypting the whole file. Never holds more than a chunk in memory.
   */
  async finishPartChunked(k: string) {
    const src = `${safe(k)}.part`;
    const total = (await fs.stat(src)).size;
    const tmp = `${safe(k)}.tmp`;
    const head = Buffer.alloc(15);
    head.write('UB2', 0); head.writeUInt32BE(CHUNK, 3); head.writeBigUInt64BE(BigInt(total), 7);
    const inp = await fs.open(src, 'r');
    const out = await fs.open(tmp, 'w');
    try {
      await out.write(head);
      const buf = Buffer.alloc(CHUNK);
      for (let pos = 0; pos < total; pos += CHUNK) {
        const { bytesRead } = await inp.read(buf, 0, Math.min(CHUNK, total - pos), pos);
        const iv = randomBytes(12);
        const c = createCipheriv('aes-256-gcm', key(), iv);
        const enc = Buffer.concat([c.update(buf.subarray(0, bytesRead)), c.final()]);
        await out.write(Buffer.concat([iv, c.getAuthTag(), enc]));
      }
    } finally { await inp.close(); await out.close(); }
    await fs.rename(tmp, safe(k));
    await fs.rm(src, { force: true });
    return total;
  },
  /** Size of a chunked ("UB2") file's plain content. */
  async chunkedSize(k: string) {
    const f = await fs.open(safe(k), 'r');
    try {
      const head = Buffer.alloc(15);
      await f.read(head, 0, 15, 0);
      if (head.subarray(0, 3).toString() !== 'UB2') throw new Error('Unknown file format');
      return Number(head.readBigUInt64BE(7));
    } finally { await f.close(); }
  },
  /** Plain bytes start..end (inclusive) of a chunked file. */
  async readRange(k: string, start: number, end: number) {
    const f = await fs.open(safe(k), 'r');
    try {
      const head = Buffer.alloc(15);
      await f.read(head, 0, 15, 0);
      if (head.subarray(0, 3).toString() !== 'UB2') throw new Error('Unknown file format');
      const size = head.readUInt32BE(3), total = Number(head.readBigUInt64BE(7));
      const parts: Buffer[] = [];
      for (let i = Math.floor(start / size); i * size <= end && i * size < total; i++) {
        const len = Math.min(size, total - i * size);
        const rec = Buffer.alloc(28 + len);
        await f.read(rec, 0, rec.length, 15 + i * (28 + size));
        const d = createDecipheriv('aes-256-gcm', key(), rec.subarray(0, 12));
        d.setAuthTag(rec.subarray(12, 28));
        const plain = Buffer.concat([d.update(rec.subarray(28)), d.final()]);
        parts.push(plain.subarray(Math.max(0, start - i * size), Math.min(len, end - i * size + 1)));
      }
      return Buffer.concat(parts);
    } finally { await f.close(); }
  },
  async finishPart(k: string) {
    const file = `${safe(k)}.part`;
    const data = await fs.readFile(file);
    await this.put(k, data);
    await fs.rm(file, { force: true });
    return data.length;
  },
};
