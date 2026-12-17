import { Router } from 'express';
import { h } from '../common/handler.js';
import { callerOf, requireRole } from '../common/auth.js';
import { parseQuery, validate } from '../common/validate.js';
import { AcceptBody, AssetListQuery, CreateAssetBody, IssueBody, NoteBody, RepairBody, WriteOffBody } from './assets.schema.js';
import * as service from './assets.service.js';
import { writeOff } from './write-off.service.js';

export const assetsRouter = Router();

assetsRouter.get(
  '/api/assets',
  requireRole('employee', 'storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.list(parseQuery(AssetListQuery, req.query), callerOf(req)));
  }),
);

assetsRouter.get(
  '/api/assets/:id',
  requireRole('employee', 'storekeeper', 'auditor'),
  h(async (req, res) => {
    res.json(await service.get(req.params.id, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets',
  requireRole('storekeeper'),
  validate(CreateAssetBody),
  h(async (req, res) => {
    res.status(201).json(await service.create(req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/issue',
  requireRole('storekeeper'),
  validate(IssueBody),
  h(async (req, res) => {
    res.json(await service.issue(req.params.id, req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/accept',
  requireRole('storekeeper'),
  validate(AcceptBody),
  h(async (req, res) => {
    res.json(await service.accept(req.params.id, req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/repair',
  requireRole('storekeeper'),
  validate(RepairBody),
  h(async (req, res) => {
    res.json(await service.sendToRepair(req.params.id, req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/repair/finish',
  requireRole('storekeeper'),
  validate(NoteBody),
  h(async (req, res) => {
    res.json(await service.finishRepair(req.params.id, req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/mark-lost',
  requireRole('storekeeper', 'auditor'),
  validate(NoteBody),
  h(async (req, res) => {
    res.json(await service.markLost(req.params.id, req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/restore',
  requireRole('storekeeper'),
  validate(AcceptBody),
  h(async (req, res) => {
    res.json(await service.restore(req.params.id, req.body, callerOf(req)));
  }),
);

assetsRouter.post(
  '/api/assets/:id/writeoff',
  requireRole('auditor'),
  validate(WriteOffBody),
  h(async (req, res) => {
    res.json(await writeOff(req.params.id, req.body, callerOf(req)));
  }),
);
