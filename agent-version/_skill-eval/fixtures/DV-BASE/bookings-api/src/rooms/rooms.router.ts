import { Router } from 'express';
import { requireRole } from '../common/auth.js';
import { listRooms } from './rooms.service.js';

export const roomsRouter = Router();

roomsRouter.get('/api/rooms', requireRole('employee', 'admin'), async (_req, res, next) => {
  try {
    res.json(await listRooms());
  } catch (e) {
    next(e);
  }
});
