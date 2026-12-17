import { z } from 'zod';

export const TRANSFER_STATUSES = ['IN_TRANSIT', 'COMPLETED', 'CANCELLED'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const StartTransferBody = z.object({
  assetId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
});
export type StartTransferBody = z.infer<typeof StartTransferBody>;

export const StartBatchBody = z.object({
  assetIds: z.array(z.string().uuid()).min(1).max(50),
  toWarehouseId: z.string().uuid(),
});
export type StartBatchBody = z.infer<typeof StartBatchBody>;

export const TransferListQuery = z.object({
  status: z.enum(TRANSFER_STATUSES).optional(),
  warehouseId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type TransferListQuery = z.infer<typeof TransferListQuery>;

export const TransferDto = z.object({
  id: z.string().uuid(),
  assetId: z.string().uuid(),
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  status: z.enum(TRANSFER_STATUSES),
  createdBy: z.string().uuid(),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
});
export type TransferDto = z.infer<typeof TransferDto>;
