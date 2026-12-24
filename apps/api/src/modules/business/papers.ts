import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, evidenceType, safeFileName } from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { tenantId } from '../../common/context';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { BadRequestException } from '../../http/exceptions';
import { StreamableFile } from '../../http/streamable';

/** Stores a business paper (encrypted) after checking that its contents match its type. Shared by the locker and partner orders. */
export async function storePaper(req: Request, fileName: string) {
  rateLimit(`business-doc:${tenantId()}`, 30);
  const data = await readBody(req, EVIDENCE_MAX_BYTES);
  if (!data.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'The file is empty' });
  const ext = evidenceType(fileName, data.subarray(0, 512));
  if (!ext) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Choose a PDF, PNG, JPG, Word, Excel, CSV or text file (its contents must match its type)' });
  const fileKey = `${tenantId()}/business/${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`;
  await storage.put(fileKey, data);
  return { fileKey, fileName: `${safeFileName(fileName).replace(/\.[A-Za-z0-9]{2,5}$/, '')}.${ext}`, mimeType: EVIDENCE_TYPES[ext].mime, sizeBytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}

/** Sends a paper as a download that cannot run in the browser or stay in a cache. */
export async function sendPaper(res: Response, f: { fileKey: string; fileName: string; mimeType: string }) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return new StreamableFile(await storage.get(f.fileKey), { type: f.mimeType, disposition: `attachment; filename="${safeFileName(f.fileName)}"` });
}
