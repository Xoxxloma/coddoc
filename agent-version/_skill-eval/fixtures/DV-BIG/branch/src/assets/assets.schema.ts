import { z } from 'zod';
import { ASSET_STATUSES } from './asset-status.js';
import { ASSET_CATEGORIES } from './asset-category.js';
import { WRITE_OFF_CAUSES } from './write-off-cause.js';

export const AssetTag = z.string().regex(/^[A-Z]{2,4}-\d{4,8}$/, 'инвентарный номер — вида NB-000123');

export const CreateAssetBody = z.object({
  assetTag: AssetTag,
  category: z.enum(ASSET_CATEGORIES),
  model: z.string().min(1).max(200),
  serialNo: z.string().max(100).nullable().default(null),
  warehouseId: z.string().uuid(),
  purchasedAt: z.string().date().nullable().default(null),
  purchasePrice: z.number().nonnegative().nullable().default(null),
});
export type CreateAssetBody = z.infer<typeof CreateAssetBody>;

export const IssueBody = z.object({ holderId: z.string().uuid(), note: z.string().max(500).optional() });
export type IssueBody = z.infer<typeof IssueBody>;

export const AcceptBody = z.object({ warehouseId: z.string().uuid(), note: z.string().max(500).optional() });
export type AcceptBody = z.infer<typeof AcceptBody>;

export const RepairBody = z.object({
  vendor: z.string().min(1).max(200),
  until: z.string().date(),
  note: z.string().max(500).optional(),
});
export type RepairBody = z.infer<typeof RepairBody>;

export const WriteOffBody = z.object({
  writeOffCause: z.enum(WRITE_OFF_CAUSES),
  comment: z.string().max(500).optional(),
});
export type WriteOffBody = z.infer<typeof WriteOffBody>;

export const NoteBody = z.object({ note: z.string().max(500).optional() });
export type NoteBody = z.infer<typeof NoteBody>;

export const AssetListQuery = z.object({
  warehouseId: z.string().uuid().optional(),
  status: z.enum(ASSET_STATUSES).optional(),
  category: z.enum(ASSET_CATEGORIES).optional(),
  holderId: z.string().uuid().optional(),
  q: z.string().min(2).max(50).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AssetListQuery = z.infer<typeof AssetListQuery>;

/** Единица оборудования в ответах API. */
export const AssetDto = z.object({
  id: z.string().uuid(),
  assetTag: z.string(),
  category: z.enum(ASSET_CATEGORIES),
  model: z.string(),
  serialNo: z.string().nullable(),
  status: z.enum(ASSET_STATUSES),
  warehouseId: z.string().uuid().nullable(),
  holderId: z.string().uuid().nullable(),
  purchasedAt: z.string().nullable(),
  repairUntil: z.string().nullable(),
  repairVendor: z.string().nullable(),
  lastCountedAt: z.string().datetime().nullable(),
  writtenOffAt: z.string().datetime().nullable(),
  writeOffCause: z.enum(WRITE_OFF_CAUSES).nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AssetDto = z.infer<typeof AssetDto>;
