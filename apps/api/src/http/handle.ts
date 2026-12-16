import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Wraps an async route handler for Express: errors go to the error handler, and the returned value is the reply,
 * the same way the Nest routes answer — an object as JSON, a string as text, nothing as an empty body.
 * A handler that writes to `res` itself (files, streams, redirects) just returns nothing after doing so.
 */
export function handle(fn: (req: Request, res: Response) => unknown, opts: { status?: number; headers?: Record<string, string> } = {}): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .then((body) => {
        if (res.headersSent || res.writableEnded) return;
        if (opts.status) res.status(opts.status);
        for (const [k, v] of Object.entries(opts.headers ?? {})) res.setHeader(k, v);
        if (isStreamable(body)) return sendStream(body, res);
        if (body === undefined || body === null) return void res.send();
        if (typeof body === 'object') return void res.json(body);
        res.send(String(body));
      })
      .catch(next);
  };
}

/** A file reply (StreamableFile): has getStream() and the headers to send with it. */
interface Streamable { getStream(): NodeJS.ReadableStream & { errored?: unknown }; getHeaders(): { type?: string; disposition?: string; length?: number } }
function isStreamable(b: unknown): b is Streamable {
  return !!b && typeof (b as Streamable).getStream === 'function' && typeof (b as Streamable).getHeaders === 'function';
}
function sendStream(body: Streamable, res: Response) {
  const h = body.getHeaders();
  if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', h.type ?? 'application/octet-stream');
  if (h.disposition && !res.getHeader('Content-Disposition')) res.setHeader('Content-Disposition', h.disposition);
  if (h.length !== undefined && !res.getHeader('Content-Length')) res.setHeader('Content-Length', String(h.length));
  const stream = body.getStream();
  stream.once('error', () => { if (!res.headersSent) res.status(400).end(); else res.destroy(); });
  res.on('close', () => { const s = stream as unknown as { destroy?: () => void }; s.destroy?.(); });
  stream.pipe(res);
}
