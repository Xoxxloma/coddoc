import { Router } from 'express';
import { requireRole } from '../common/auth.js';
import { Page } from '../common/pagination.js';
import { parseQuery } from '../common/validate.js';
import { HttpError } from '../common/errors.js';
import * as history from './history.repo.js';
import * as assets from '../assets/assets.repo.js';

export const historyRouter = Router();

/** История статусов единицы — новые сверху. */
historyRouter.get('/api/assets/:id/history', requireRole('storekeeper', 'auditor'), async (req, res, next) => {
  try {
    const page = parseQuery(Page, req.query);
    if (!(await assets.findById(req.params.id))) throw new HttpError(404, 'ASSET_NOT_FOUND', 'Единица не найдена');
    const rows = await history.byAsset(req.params.id, page.limit, page.offset);
    res.json(
      rows.map((h) => ({
        from: h.from_status,
        to: h.to_status,
        warehouseId: h.warehouse_id,
        actorId: h.actor_id,
        note: h.note,
        at: h.at.toISOString(),
      })),
    );
  } catch (e) {
    next(e);
  }
});
