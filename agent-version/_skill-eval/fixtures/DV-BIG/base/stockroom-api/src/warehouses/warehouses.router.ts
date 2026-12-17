import { Router } from 'express';
import { z } from 'zod';
import { h } from '../common/handler.js';
import { requireRole } from '../common/auth.js';
import { parseQuery, validate } from '../common/validate.js';
import { CreateWarehouseBody, KeeperBody, UpdateWarehouseBody } from './warehouses.schema.js';
import * as service from './warehouses.service.js';

export const warehousesRouter = Router();

const ListQuery = z.object({ active: z.enum(['true', 'false']).default('true') });

warehousesRouter.get(
  '/api/warehouses',
  requireRole('employee', 'storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.list(parseQuery(ListQuery, req.query).active === 'true'));
  }),
);

warehousesRouter.get(
  '/api/warehouses/:id',
  requireRole('storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.get(req.params.id));
  }),
);

warehousesRouter.post(
  '/api/warehouses',
  requireRole('admin'),
  validate(CreateWarehouseBody),
  h(async (req, res) => {
    res.status(201).json(await service.create(req.body));
  }),
);

warehousesRouter.patch(
  '/api/warehouses/:id',
  requireRole('admin'),
  validate(UpdateWarehouseBody),
  h(async (req, res) => {
    res.json(await service.update(req.params.id, req.body));
  }),
);

warehousesRouter.post(
  '/api/warehouses/:id/keepers',
  requireRole('admin'),
  validate(KeeperBody),
  h(async (req, res) => {
    res.json(await service.addKeeper(req.params.id, req.body.userId));
  }),
);

warehousesRouter.delete(
  '/api/warehouses/:id/keepers/:userId',
  requireRole('admin'),
  h(async (req, res) => {
    res.json(await service.removeKeeper(req.params.id, req.params.userId));
  }),
);
