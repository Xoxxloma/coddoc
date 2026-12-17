import type { Request, RequestHandler, Response } from 'express';

/** Асинхронный обработчик: исключение — в errorHandler через next. */
export const h =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };
