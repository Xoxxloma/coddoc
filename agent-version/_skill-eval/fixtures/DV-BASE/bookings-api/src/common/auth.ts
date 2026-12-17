import type { Request, RequestHandler } from 'express';
import { HttpError } from './errors.js';

export type Role = 'employee' | 'admin';

export interface Caller {
  id: string;
  role: Role;
}

/** Вызывающий — из заголовков шлюза: `x-user-id`, `x-user-role`. */
export function callerOf(req: Request): Caller {
  const id = req.header('x-user-id');
  const role = req.header('x-user-role');
  if (!id || (role !== 'employee' && role !== 'admin')) throw new HttpError(401, 'UNAUTHORIZED', 'Нет пользователя');
  return { id, role };
}

export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  const caller = callerOf(req);
  if (!roles.includes(caller.role)) return next(new HttpError(403, 'FORBIDDEN', 'Недостаточно прав'));
  next();
};
