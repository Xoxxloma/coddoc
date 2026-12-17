import type { Request, RequestHandler } from 'express';
import { HttpError } from './errors.js';

export const ROLES = ['employee', 'storekeeper', 'auditor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface Caller {
  id: string;
  role: Role;
}

const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);

/** Вызывающий — из заголовков шлюза: `x-user-id`, `x-user-role`. Нет или роль неизвестна — 401. */
export function callerOf(req: Request): Caller {
  const id = req.header('x-user-id');
  const role = req.header('x-user-role');
  if (!id || !isRole(role)) throw new HttpError(401, 'UNAUTHORIZED', 'Нет пользователя');
  return { id, role };
}

/** Пускает только перечисленные роли; `admin` пускается всегда. Иначе — 403 FORBIDDEN. */
export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  try {
    const caller = callerOf(req);
    if (caller.role !== 'admin' && !roles.includes(caller.role)) return next(new HttpError(403, 'FORBIDDEN', 'Недостаточно прав'));
    next();
  } catch (e) {
    next(e);
  }
};
