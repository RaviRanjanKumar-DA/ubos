import { HttpException } from './exceptions';
import { Logger } from '../common/logger';
import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { contextStore } from '../common/context';

const log = new Logger('Error');

/**
 * One error shape for every route: { code, message, details, traceId }.
 * Unknown errors are logged with their stack and answered with a generic 500, so nothing internal leaks.
 */
export function errorResponse(err: unknown): { status: number; body: Record<string, unknown> } {
  const traceId = contextStore.getStore()?.traceId;
  if (err instanceof HttpException) {
    const raw = err.getResponse();
    const b = typeof raw === 'object' ? (raw as Record<string, unknown>) : { message: raw };
    const status = err.getStatus();
    return { status, body: { code: b.code ?? (status === 404 ? 'NOT_FOUND' : 'ERROR'), message: b.message ?? err.message, details: b.details, traceId } };
  }
  if (err instanceof ZodError) {
    return { status: 400, body: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: err.flatten(), traceId } };
  }
  // body-parser: malformed JSON or a body over the size limit. Its status is safe to pass on; its text is not shown.
  const e = err as { type?: string; status?: number } | null;
  if (e && typeof e.type === 'string' && typeof e.status === 'number' && e.status >= 400 && e.status < 500) {
    return { status: e.status, body: { code: e.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'ERROR', message: e.status === 413 ? 'Request body too large' : 'Invalid request body', traceId } };
  }
  log.error(err instanceof Error ? err.stack : String(err), traceId);
  return { status: 500, body: { code: 'INTERNAL_ERROR', message: 'Something went wrong', traceId } };
}

/** Express error handler (last middleware of a router). */
export function expressErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const { status, body } = errorResponse(err);
  res.status(status).json(body);
}
