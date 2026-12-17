import { z } from 'zod';
import { COUNT_STATUSES } from './count-status.js';
import { DISCREPANCY_KINDS } from './discrepancy-kind.js';

export const StartCountBody = z.object({
  warehouseId: z.string().uuid(),
  note: z.string().max(500).optional(),
});
export type StartCountBody = z.infer<typeof StartCountBody>;

export const MarkBody = z.object({
  assetTag: z.string().trim().min(1).max(32),
  note: z.string().max(500).optional(),
});
export type MarkBody = z.infer<typeof MarkBody>;

export const CountListQuery = z.object({
  warehouseId: z.string().uuid().optional(),
  status: z.enum(COUNT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type CountListQuery = z.infer<typeof CountListQuery>;

/** Инвентаризация в ответах API. */
export const CountDto = z.object({
  id: z.string().uuid(),
  warehouseId: z.string().uuid(),
  status: z.enum(COUNT_STATUSES),
  note: z.string().nullable(),
  startedBy: z.string().uuid(),
  startedAt: z.string().datetime(),
  submittedAt: z.string().datetime().nullable(),
  decidedBy: z.string().uuid().nullable(),
  decidedAt: z.string().datetime().nullable(),
  expected: z.number().int(),
  found: z.number().int(),
  discrepancies: z.number().int(),
  progressPercent: z.number().int().min(0).max(100),
});
export type CountDto = z.infer<typeof CountDto>;

/** Отметка в ответах API. */
export const MarkDto = z.object({
  id: z.string().uuid(),
  countId: z.string().uuid(),
  assetTag: z.string(),
  assetId: z.string().uuid().nullable(),
  discrepancyKind: z.enum(DISCREPANCY_KINDS).nullable(),
  note: z.string().nullable(),
  markedBy: z.string().uuid(),
  markedAt: z.string().datetime(),
});
export type MarkDto = z.infer<typeof MarkDto>;
