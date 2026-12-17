import type { RequestHandler } from 'express';
import type { ZodTypeAny, z } from 'zod';
import { HttpError } from './errors.js';

const message = (issues: { path: (string | number)[]; message: string }[]) =>
  issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');

/** Тело запроса по схеме; не прошло — 400 VALIDATION_ERROR. */
export const validate = (schema: ZodTypeAny): RequestHandler => (req, _res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(new HttpError(400, 'VALIDATION_ERROR', message(r.error.issues)));
  req.body = r.data;
  next();
};

/** Параметры строки запроса по схеме; не прошло — 400 VALIDATION_ERROR. */
export function parseQuery<S extends ZodTypeAny>(schema: S, query: unknown): z.infer<S> {
  const r = schema.safeParse(query);
  if (!r.success) throw new HttpError(400, 'VALIDATION_ERROR', message(r.error.issues));
  return r.data;
}
