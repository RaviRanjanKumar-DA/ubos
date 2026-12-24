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

/**
 * Like parse, for editing part of a record (a `.partial()` schema): only the fields that were really sent come back.
 * Zod fills in `.default()` values for missing fields even in a partial schema, and saving those would silently reset
 * the record (an event published with just { status } would lose its ticket price).
 */
export function parsePatch<S extends ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const out = parse(schema, value) as Record<string, unknown>;
  const sent = Object.keys((value ?? {}) as object);
  return Object.fromEntries(Object.entries(out).filter(([k]) => sent.includes(k))) as z.output<S>;
}
