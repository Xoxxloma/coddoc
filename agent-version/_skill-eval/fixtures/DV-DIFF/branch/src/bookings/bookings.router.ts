import { Router } from 'express';
import { callerOf, requireRole } from '../common/auth.js';
import { validate } from '../common/validate.js';
import { CreateBookingBody, FeedbackBody, ListQuery } from './bookings.schema.js';
import * as service from './bookings.service.js';

export const bookingsRouter = Router();

bookingsRouter.get('/api/bookings', requireRole('employee', 'admin'), async (req, res, next) => {
  try {
    res.json(await service.list(ListQuery.parse(req.query), callerOf(req)));
  } catch (e) {
    next(e);
  }
});

bookingsRouter.get('/api/bookings/:id', requireRole('employee', 'admin'), async (req, res, next) => {
  try {
    res.json(await service.get(req.params.id, callerOf(req)));
  } catch (e) {
    next(e);
  }
});

bookingsRouter.post('/api/bookings', requireRole('employee'), validate(CreateBookingBody), async (req, res, next) => {
  try {
    res.status(201).json(await service.create(req.body, callerOf(req)));
  } catch (e) {
    next(e);
  }
});

bookingsRouter.post('/api/bookings/:id/confirm', requireRole('employee'), async (req, res, next) => {
  try {
    res.json(await service.confirm(req.params.id, callerOf(req)));
  } catch (e) {
    next(e);
  }
});

bookingsRouter.post('/api/bookings/:id/feedbacks', requireRole('employee'), validate(FeedbackBody), async (req, res, next) => {
  try {
    res.json(await service.leaveFeedback(req.params.id, callerOf(req), req.body));
  } catch (e) {
    next(e);
  }
});

bookingsRouter.post('/api/bookings/:id/check-in', requireRole('admin'), async (req, res, next) => {
  try {
    res.json(await service.checkIn(req.params.id, callerOf(req)));
  } catch (e) {
    next(e);
  }
});
