import { Router } from 'express';
import { h } from '../common/handler.js';
import { callerOf, requireRole } from '../common/auth.js';
import { parseQuery, validate } from '../common/validate.js';
import { CountListQuery, MarkBody, StartCountBody } from './counts.schema.js';
import * as service from './counts.service.js';

export const countsRouter = Router();

countsRouter.get(
  '/api/inventory-counts',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.list(parseQuery(CountListQuery, req.query)));
  }),
);

countsRouter.get(
  '/api/inventory-counts/:id',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.get(req.params.id));
  }),
);

countsRouter.post(
  '/api/inventory-counts',
  requireRole('storekeeper'),
  validate(StartCountBody),
  h(async (req, res) => {
    res.status(201).json(await service.start(req.body, callerOf(req)));
  }),
);

countsRouter.post(
  '/api/inventory-counts/:id/marks',
  requireRole('storekeeper'),
  validate(MarkBody),
  h(async (req, res) => {
    const { mark, created } = await service.mark(req.params.id, req.body, callerOf(req));
    res.status(created ? 201 : 200).json(mark);
  }),
);

countsRouter.post(
  '/api/inventory-counts/:id/submit',
  requireRole('storekeeper'),
  h(async (req, res) => {
    res.json(await service.submit(req.params.id, callerOf(req)));
  }),
);

countsRouter.post(
  '/api/inventory-counts/:id/approve',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.approve(req.params.id, callerOf(req)));
  }),
);

countsRouter.post(
  '/api/inventory-counts/:id/recount',
  requireRole('auditor'),
  h(async (req, res) => {
    res.json(await service.recount(req.params.id, callerOf(req)));
  }),
);

countsRouter.post(
  '/api/inventory-counts/:id/cancel',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.cancel(req.params.id, callerOf(req)));
  }),
);
