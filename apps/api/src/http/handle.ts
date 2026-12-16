import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Wraps an async route handler for Express: errors go to the error handler, and the returned value is the reply,
 * the same way the Nest routes answer — an object as JSON, a string as text, nothing as an empty body.
 * A handler that writes to `res` itself (files, streams, redirects) just returns nothing after doing so.
 */
export function handle(fn: (req: Request, res: Response) => unknown, opts: { status?: number } = {}): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .then((body) => {
        if (res.headersSent || res.writableEnded) return;
        if (opts.status) res.status(opts.status);
        if (body === undefined || body === null) return void res.send();
        if (typeof body === 'object') return void res.json(body);
        res.send(String(body));
      })
      .catch(next);
  };
}
