import type { RequestHandler } from 'express';
import { HttpError } from './errors.js';

/**
 * Фиче-флаги сервиса. Включённые — в переменной `FEATURE_FLAGS` через запятую; читаются при старте.
 * Выключенный флаг прячет ручки целиком: 404 NOT_FOUND, как будто пути нет.
 */
export const FLAGS = ['transfers-batch'] as const;
export type Flag = (typeof FLAGS)[number];

const enabled = new Set(
  (process.env.FEATURE_FLAGS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

export function isEnabled(flag: Flag): boolean {
  return enabled.has(flag);
}

/** Мидлварь для ручек за флагом. */
export const requireFlag = (flag: Flag): RequestHandler => (_req, _res, next) => {
  if (!isEnabled(flag)) return next(new HttpError(404, 'NOT_FOUND', 'Нет такого пути'));
  next();
};
