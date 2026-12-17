import { z } from 'zod';

export const CreateWarehouseBody = z.object({
  code: z.string().regex(/^[A-Z0-9-]{2,16}$/, 'код склада — заглавные буквы, цифры, дефис'),
  title: z.string().min(1).max(200),
  address: z.string().min(1).max(500),
});
export type CreateWarehouseBody = z.infer<typeof CreateWarehouseBody>;

export const UpdateWarehouseBody = z
  .object({
    title: z.string().min(1).max(200).optional(),
    address: z.string().min(1).max(500).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'нечего менять' });
export type UpdateWarehouseBody = z.infer<typeof UpdateWarehouseBody>;

export const KeeperBody = z.object({ userId: z.string().uuid() });
export type KeeperBody = z.infer<typeof KeeperBody>;

/** Склад в ответах API; `stock` — число единиц на складе по статусам. */
export const WarehouseDto = z.object({
  id: z.string().uuid(),
  code: z.string(),
  title: z.string(),
  address: z.string(),
  isActive: z.boolean(),
  keepers: z.array(z.string().uuid()),
  stock: z.record(z.number().int()),
});
export type WarehouseDto = z.infer<typeof WarehouseDto>;
