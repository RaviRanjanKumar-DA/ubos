import type { Request } from 'express';
import { BadRequestException } from '../http/exceptions';

/** Reads a raw upload into memory. Past `max` nothing more is kept, and the sender gets a clear message at the end. */
export function readBody(req: Request, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= max) parts.push(c); else parts.length = 0; });
    req.on('end', () => (size > max ? reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: `Choose a file under ${Math.round(max / 1024 / 1024)} MB` })) : resolve(Buffer.concat(parts))));
    req.on('error', reject);
  });
}
