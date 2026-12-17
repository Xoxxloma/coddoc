import type { RequestHandler } from 'express';
import type { ZodTypeAny } from 'zod';
import { HttpError } from './errors.js';

/** Тело запроса по схеме; не прошло — 400 VALIDATION_ERROR. */
export const validate = (schema: ZodTypeAny): RequestHandler => (req, _res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(new HttpError(400, 'VALIDATION_ERROR', r.error.issues.map((i) => i.message).join('; ')));
  req.body = r.data;
  next();
};
