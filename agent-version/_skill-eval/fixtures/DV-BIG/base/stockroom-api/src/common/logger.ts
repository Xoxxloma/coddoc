import type { RequestHandler } from 'express';

type Level = 'info' | 'warn' | 'error';

/** Строка лога в JSON: уровень, сообщение, поля. */
export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}

/** Лог запроса: метод, путь, статус, время. */
export const requestLog: RequestHandler = (req, res, next) => {
  const t0 = Date.now();
  res.on('finish', () => log('info', 'http', { method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t0 }));
  next();
};
