import { BadRequestException } from '../http/exceptions';
import { z, ZodTypeAny } from 'zod';

/** Validates a request body/query with zod; failures become 400 VALIDATION_ERROR. */
export function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid input', details: r.error.flatten() });
  }
  return r.data;
}
