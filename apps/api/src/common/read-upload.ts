import type { Request } from 'express';
import { BadRequestException } from '../http/exceptions';

/** A raw request body up to `max` bytes, for small files that are checked before they are stored. */
export function readUpload(req: Request, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) { req.destroy(); reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: `Choose a file under ${Math.round(max / 1024 / 1024)} MB` })); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
