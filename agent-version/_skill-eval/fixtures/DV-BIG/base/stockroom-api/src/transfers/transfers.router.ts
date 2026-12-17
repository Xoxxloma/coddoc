import { Router } from 'express';
import { h } from '../common/handler.js';
import { callerOf, requireRole } from '../common/auth.js';
import { requireFlag } from '../common/feature-flags.js';
import { parseQuery, validate } from '../common/validate.js';
import { StartBatchBody, StartTransferBody, TransferListQuery } from './transfers.schema.js';
import * as service from './transfers.service.js';

export const transfersRouter = Router();

transfersRouter.get(
  '/api/transfers',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.list(parseQuery(TransferListQuery, req.query)));
  }),
);

transfersRouter.get(
  '/api/transfers/:id',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.get(req.params.id));
  }),
);

transfersRouter.post(
  '/api/transfers',
  requireRole('storekeeper'),
  validate(StartTransferBody),
  h(async (req, res) => {
    res.status(201).json(await service.start(req.body, callerOf(req)));
  }),
);

transfersRouter.post(
  '/api/transfers/batch',
  requireFlag('transfers-batch'),
  requireRole('storekeeper'),
  validate(StartBatchBody),
  h(async (req, res) => {
    res.status(201).json(await service.startBatch(req.body, callerOf(req)));
  }),
);

transfersRouter.post(
  '/api/transfers/:id/complete',
  requireRole('storekeeper'),
  h(async (req, res) => {
    res.json(await service.complete(req.params.id, callerOf(req)));
  }),
);

transfersRouter.post(
  '/api/transfers/:id/cancel',
  requireRole('storekeeper'),
  h(async (req, res) => {
    res.json(await service.cancel(req.params.id, callerOf(req)));
  }),
);
