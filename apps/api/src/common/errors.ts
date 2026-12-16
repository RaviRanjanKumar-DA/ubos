import { ArgumentsHost, BadRequestException, Catch, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { z, ZodTypeAny } from 'zod';
import { errorResponse } from '../http/errors';

/** Validates a request body/query with zod; failures become 400 VALIDATION_ERROR. */
export function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid input', details: r.error.flatten() });
  }
  return r.data;
}

/** Standard error shape for the Nest routes still being moved to Express: { code, message, details, traceId }. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = errorResponse(err);
    return res.status(status).json(body);
  }
}
